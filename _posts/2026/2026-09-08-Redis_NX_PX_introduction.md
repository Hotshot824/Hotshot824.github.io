---
title: "Backend | Redis Distributed Lock with NX PX in Java"
author: Benson Hsu
date: 2026-09-08
category: Jekyll
layout: post
mermaid: true
tags: [software, redis, java, distributed-systems, concurrency]
---

> 在單體架構轉向分散式架構的過程中，**Lock** 的邊界從 JVM 記憶體跨越到了網路。雖然 Java 社群有開箱即用的 Redisson 框架，
> 但理解底層 SET key value NX PX 與 Lua 腳本的協同機制，才是掌握分散式並發控制與除錯能力的關鍵基石。
{:.block-tip}

> 本文將從 JVM 單機鎖失效的本質出發，剖析 Redis 鎖從早期的 SETNX 演進至 SET ... NX PX 的關鍵原因，
> 並透過 Spring Data Redis (StringRedisTemplate) 實作一個支援 AutoCloseable（try-with-resources）的安全分散式鎖。
{:.block-warning}

---

### 1. Why Single-Node Locks Fail in Distributed Systems

> **核心問題**：Java 單機同步原語的假設基礎是「單一 JVM 共享記憶體（Shared Heap Memory）」，
> 當系統水平擴展至多個 Spring Boot 實例（Pods）時，單機鎖無法跨越網路邊界。
{:.block-tip}

在傳統單體應用（Monolithic Application）中，當多個執行緒需要競爭修改同一筆資源（例如扣減庫存、扣款）時，Java 開發者通常會直接使用 JDK 提供的同步工具：
- `synchronized` 關鍵字（依賴 JVM 物件頭部的 Mark Word 與 Monitor 機制）
- `java.util.concurrent.locks.ReentrantLock`（依賴 AQS - AbstractQueuedSynchronizer）

這些機制之所以能保證執行緒安全，是因為所有執行緒都在**同一個 JVM 進程**內運行，共享相同的記憶體定址空間，CPU 與作業系統核心能夠透過 CAS 原語與記憶體屏障提供強一致性保護。

然而，當系統走向微服務架構並透過 Kubernetes 進行 **水平擴展（Scale Out）**，部署了多個獨立的 Spring Boot 實例時，單機鎖就徹底失去了保護能力：

```mermaid
%%{init: {'themeVariables': { 'fontSize': '16px' }}}%%
graph TD
    UserA["User Request 1"] --> Pod1["Spring Boot (Pod 1)<br/>(local: ReentrantLock)"]
    UserB["User Request 2"] --> Pod2["Spring Boot (Pod 2)<br/>(local: ReentrantLock)"]

    Pod1 -->|Concurrent Read /<br/>Deduct Stock| DB[(Shared Database)]
    Pod2 -->|Concurrent Read /<br/>Deduct Stock| DB

    subgraph Problem ["Race Condition"]
        Pod1
        Pod2
    end
```

如上圖所示，Pod 1 內的 `ReentrantLock` 只能鎖住 Pod 1 內部的執行緒，完全無法感知 Pod 2 正在同時存取資料庫，最終導致嚴重的 **Race Condition（競態條件）** 與超賣事故。

要解決多實例之間的資源互斥，我們必須將鎖的狀態提升至所有 Pod 都能存取的 **外部集中式儲存**。
而具備百萬級 QPS、記憶體操作以及單執行緒指令序列化特性的 **Redis**，便成了最常見的協調者。

> 所以分散式鎖的核心本質是，由一個第三方的集中式服務（Redis、ZooKeeper、etcd）來管理鎖的狀態，所有分散式節點都透過網路協議與這個服務進行互斥協調。

> 要注意第三方集中式服務依然會遇到 Atomicity、Deadlock、Unlock Safety 等問題，再深入的底層討論不在這篇文章範圍內，
> 本文將專注於 Redis 的 NX PX 如何解決這些問題。
{:.block-warning}

---

### 2. The Evolution & Anti-Patterns of Redis Locks

> **核心原則**：「加鎖」與「設定過期時間」必須在單一指令週期內完成（原子性），任何分步呼叫在遇到伺服器重啟或網路抖動時，都會退化為全系統的永久死鎖。
{:.block-tip}

#### 2.1 Early Approach: Two-Step setnx() + expire() Calls (Fatal Deadlock Vulnerability)

> 即使放到單體 Lock 也會有 Lock 之後出現 Crash 導致 Deadlock 的問題

在 Redis 早期版本中，許多 Java 開發者會使用 `RedisTemplate` 寫出類似以下的程式碼：

```java
// Classic Anti-Pattern: SETNX + EXPIRE (Non-atomic)
Boolean success = stringRedisTemplate.opsForValue().setIfAbsent("lock:order:1001", "1");

if (Boolean.TRUE.equals(success)) {
    // If the EXPIRE command never reaches Redis, the lock will remain indefinitely.
    stringRedisTemplate.expire("lock:order:1001", 30, TimeUnit.SECONDS);

    try {
        // Business logic
        doBusiness();
    } finally {
        stringRedisTemplate.delete("lock:order:1001");
    }
}
```

這段程式碼在分散式環境中存在致命漏洞：**`SETNX` 與 `EXPIRE` 不是原子操作（Non-atomic）**。

```mermaid
%%{init: {'themeVariables': { 'fontSize': '16px' }}}%%
sequenceDiagram
    autonumber
    actor PodA as Pod A
    participant Redis as Redis Server

    PodA->>Redis: SETNX lock:order:1001 "1"
    Redis-->>PodA: (integer) 1 (Acquired)
    Note over PodA: Critical Failure (JVM OOM / Pod Restart)
    Note right of Redis: EXPIRE command dropped<br/>TTL = -1 (Infinite)
    actor PodB as Pod B
    PodB->>Redis: SETNX lock:order:1001 "1"
    Redis-->>PodB: (integer) 0 (Rejected)
    Note over PodB: Permanent Deadlock
```

> 只要 Pod 在執行 SETNX 成功後、尚未送出 EXPIRE 之前發生崩潰，這個 Key 就會永久駐留在 Redis 中（TTL = -1）。
> 後續所有請求都會被永遠擋在門外，造成不可逆的死鎖。
{:.block-danger}

#### 2.2 Modern Approach: Single-Command Atomicity via SET key value NX PX

> 於是聰明的你立刻想到了，取得 Lock 的服務一定會有意外崩潰的可能性，那我們能不能給這個 Lock 加上一個 TTL 呢，
> 這樣即使服務 Crash 也能自動釋放鎖，避免死鎖
{:.block-tip}

為徹底解決死鎖問題，Redis 2.6.12 擴充了標準的 `SET` 指令，將互斥判斷與逾時設定合併為單一原子操作：

```bash
SET lock:order:1001 "uuid-token" NX PX 30000
```

在 Spring Data Redis 中，官方直接封裝了對應的原子方法：

```java
// Native atomic operation: SET key value NX PX
Boolean acquired = stringRedisTemplate.opsForValue().setIfAbsent(
    "lock:order:1001",
    requestId,                     // Unique Request ID / UUID (Prevents accidental deletion)
    Duration.ofMillis(30000)       // Millisecond-level TTL (Prevents deadlock)
);
```

指令參數精準剖析如下：

| 參數 | 類型 / 對應 API | 作用與職責 |
| :--- | :--- | :--- |
| `Key` | `String` | 鎖定的資源識別碼（例如 `lock:order:1001`） |
| `Value` | `String (UUID)` | 每個請求產生的唯一隨機識別碼，用於**釋放鎖時校驗身分** |
| `NX` | `setIfAbsent` | **Not Exist**：只有 Key 不存在時才寫入，保證互斥性 |
| `PX 30000` | `Duration.ofMillis(30000)` | 設定毫秒級過期時間，確保節點崩潰時鎖能自動釋放（防死鎖） |

底層透過 Redis 單執行緒依序執行指令的特性，`SET ... NX PX` 保證「檢查 Key 是否存在」與「寫入並設定過期時間」在同一個 CPU 指令週期內完成，完全杜絕了加鎖階段的死鎖破口。

---

### 3. The Danger of Careless Unlocking & Lua Script

> 解鎖絕非單純的 delete(key)，必須嚴格核對「當前持有鎖的 Value 是否為自己」，且核對與刪除必須具備原子性。
{:.block-tip}

#### 3.1 Why Direct delete(key) Causes Accidental Lock Deletion?

在 Java 實務開發中，許多人會在 `finally` 區塊直接呼叫 `stringRedisTemplate.delete(key)`。然而在高並發環境下，
這會引發嚴重的**連鎖誤刪（Cascading Lock Mis-deletion）**：

```mermaid
%%{init: {'themeVariables': { 'fontSize': '16px' }}}%%
sequenceDiagram
    autonumber
    actor A as Pod A (Thread 1)
    actor B as Pod B (Thread 2)
    actor C as Pod C (Thread 3)
    participant Redis as Redis Server

    rect rgb(240, 248, 255)
        Note over A,Redis: Phase 1: Lock acquired, JVM Full GC occurs
        A->>Redis: SET lock "A" NX PX 5000
        Redis-->>A: OK (TTL: 5s)
        Note over A: Long STW GC / Slow query (> 5s)
    end

    rect rgb(245, 245, 245)
        Note over B,Redis: Phase 2: TTL expired, Pod B acquires lock
        Note right of Redis: Key evicted
        B->>Redis: SET lock "B" NX PX 5000
        Redis-->>B: OK
    end

    rect rgb(255, 250, 235)
        Note over A,Redis: Phase 3: Pod A resumes, deletes Pod B's lock
        Note over A: Executes finally block
        A->>Redis: DEL lock
        Redis-->>A: 1 (Deleted active lock)
    end

    rect rgb(245, 255, 245)
        Note over C,Redis: Phase 4: Mutual exclusion broken
        C->>Redis: SET lock "C" NX PX 5000
        Redis-->>C: OK
        Note over B,C: Concurrent execution in critical section
    end
```

這場災難的關鍵在於：
1. **Pod A 的業務處理時間或 GC 停頓超過了 TTL，導致鎖被 Redis 自動釋放**。
2. **Pod B 趁機取得鎖並正在執行臨界區邏輯**。
3. **Pod A 恢復執行並呼叫 `DEL`，但刪除的卻是 Pod B 的鎖**。
4. 導致 Pod C 也能取得鎖，**互斥性完全蕩然無存**。

---

#### 3.2 Proper Solution: Atomic Ownership Verification & Deletion via Lua Script

要安全解鎖，必須先透過 `GET` 比對 Key 的 Value 是否與自己加鎖時寫入的 `UUID` 一致，一致才允許執行 `DEL`。

由於「比對」與「刪除」是兩步操作，若在 Java 代碼中分開執行依然存在 Race Condition，因此必須使用 **Lua 腳本** 交給 Redis 執行：

```lua
-- KEYS[1]: Lock key name (e.g., lock:order:1001)
-- ARGV[1]: Caller's unique UUID token

if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
```

> **為什麼 Lua 腳本能保證安全？**
> Redis 在執行 Lua 腳本時會將其包裝為單一事務，執行期間不會穿插任何其他客戶端的命令。這確保了「驗證身分」與「執行刪除」兩者之間的絕對原子性。
{:.block-tip}

---

### 4. Java Implementation with Spring Data Redis

> **實務原則**：在 Java 中實作鎖時，應利用 `AutoCloseable` 介面搭配 `try-with-resources` 語法，確保無論業務正常返回或拋出 RuntimeException，都能自動觸發 Lua 安全解鎖。
{:.block-tip}

#### 4.1 Bad Example (Classic Anti-Pattern)

以下是日常程式碼審查中常見的 Anti-Pattern：

```java
@Service
public class BadOrderService {

    @Autowired
    private StringRedisTemplate redisTemplate;

    public void processOrder(String orderId) {
        String lockKey = "lock:order:" + orderId;

        // Anti-Pattern 1: Missing expiration or non-atomic two-step setup
        Boolean ok = redisTemplate.opsForValue().setIfAbsent(lockKey, "1");
        if (Boolean.TRUE.equals(ok)) {
            try {
                // Prone to being skipped if an exception occurs before this line
                redisTemplate.expire(lockKey, 10, TimeUnit.SECONDS);
                
                // Simulate time-consuming business logic
                Thread.sleep(15000); 
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                // Anti-Pattern 2: Raw delete without ownership verification; risks deleting another Pod's lock
                redisTemplate.delete(lockKey);
            }
        }
    }
}
```

---

#### 4.2 Good Example (Production-Grade `AutoCloseable` Distributed Lock Implementation)

以下是使用 `StringRedisTemplate` 封裝的完整、生產級 Java 分散式鎖元件：

##### 1. Lock Interface & Implementation (`RedisLock.java`)

```java
package com.example.lock;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.Duration;
import java.util.Collections;
import java.util.UUID;

public class RedisLock implements AutoCloseable {

    private static final String UNLOCK_LUA_SCRIPT =
            "if redis.call('get', KEYS[1]) == ARGV[1] then " +
            "    return redis.call('del', KEYS[1]) " +
            "else " +
            "    return 0 " +
            "end";

    private static final DefaultRedisScript<Long> UNLOCK_SCRIPT =
            new DefaultRedisScript<>(UNLOCK_LUA_SCRIPT, Long.class);

    private final StringRedisTemplate redisTemplate;
    private final String lockKey;
    private final String lockValue;
    private final Duration leaseTime;
    private boolean locked = false;

    public RedisLock(StringRedisTemplate redisTemplate, String lockKey, Duration leaseTime) {
        this.redisTemplate = redisTemplate;
        this.lockKey = lockKey;
        this.leaseTime = leaseTime;
        // Generate a unique identifier (UUID) for each lock instance
        this.lockValue = UUID.randomUUID().toString();
    }

    /**
     * Attempts to acquire the lock with retry support.
     */
    public boolean tryLock(long waitTimeMs, long retryIntervalMs) throws InterruptedException {
        long deadline = System.currentTimeMillis() + waitTimeMs;

        do {
            // Native single-command atomic lock acquisition: SET key value NX PX
            Boolean success = redisTemplate.opsForValue().setIfAbsent(
                    lockKey,
                    lockValue,
                    leaseTime
            );

            if (Boolean.TRUE.equals(success)) {
                this.locked = true;
                return true;
            }

            if (waitTimeMs <= 0) {
                break;
            }

            Thread.sleep(retryIntervalMs);
        } while (System.currentTimeMillis() < deadline);

        return false;
    }

    /**
     * Safely releases the lock by verifying the UUID via a Lua script before deletion.
     */
    public boolean unlock() {
        if (!locked) {
            return false;
        }
        try {
            Long result = redisTemplate.execute(
                    UNLOCK_SCRIPT,
                    Collections.singletonList(lockKey),
                    lockValue
            );
            return result != null && result > 0;
        } finally {
            this.locked = false;
        }
    }

    /**
     * Implements AutoCloseable to support try-with-resources.
     */
    @Override
    public void close() {
        unlock();
    }
}
```

##### 2. Lock Manager Factory (`DistributedLockFactory.java`)

```java
package com.example.lock;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;

@Component
public class DistributedLockFactory {

    private final StringRedisTemplate redisTemplate;

    public DistributedLockFactory(StringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    /**
     * Creates a new distributed lock instance.
     *
     * @param lockName  Name of the lock
     * @param leaseTime Expiration time (TTL) of the lock
     */
    public RedisLock getLock(String lockName, Duration leaseTime) {
        return new RedisLock(redisTemplate, "lock:" + lockName, leaseTime);
    }
}
```

##### 3. Business Caller (Clean `try-with-resources` Usage)

```java
@Service
public class OrderService {

    private static final Logger log = LoggerFactory.getLogger(OrderService.class);

    @Autowired
    private DistributedLockFactory lockFactory;

    public void processOrder(String orderId) {
        RedisLock lock = lockFactory.getLock("order:" + orderId, Duration.ofSeconds(10));

        try {
            // Attempt to acquire the lock: wait up to 2 seconds, retrying every 100ms
            if (!lock.tryLock(2000, 100)) {
                log.warn("Failed to acquire order lock; another request is currently processing: orderId={}", orderId);
                throw new IllegalStateException("System is busy, please try again later.");
            }

            // Use try-with-resources to ensure safe automatic release upon exiting the critical section
            try (lock) {
                log.info("Entered critical section, deducting stock and creating order: orderId={}", orderId);
                // Core business logic
                executeDeductStockAndCreateOrder(orderId);
                log.info("Business processing completed, exiting critical section.");
            }

        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("Lock acquisition interrupted: orderId={}", orderId, e);
        }
    }
}
```

---

#### 4.3 Practical Comparison Matrix

| 評估維度 | Bad Example (`setIfAbsent` + `delete`) | Good Example (`SET NX PX` + Lua + `AutoCloseable`) |
| :--- | :--- | :--- |
| **加鎖原子性** | 差（`setIfAbsent` 與 `expire` 拆開呼叫） | 優（原生原子性 `setIfAbsent(k, v, timeout)`） |
| **死鎖防護** | 弱（若在設置過期時間前 Pod Crash 則永久死鎖） | 強（TTL 隨同寫入，保證過期釋放） |
| **解鎖安全性** | 零防護（裸 `delete` 會誤刪他人持有的鎖） | 安全（Lua 核對 UUID Token 相符才刪除） |
| **例外安全性** | 容易因 Exception 遺漏釋放 | 透過 `AutoCloseable` 保證任何情況自動釋放 |

---

### 5. Advanced Challenges & Trade-offs

> **工程思維**：`SET NX PX` + Lua 解決了 95% 的一般並發場景，但面對超長業務執行的「鎖續約」以及主從架構的「非同步複製延遲」，我們需要清楚理解其極限。
{:.block-warning}

#### 5.1 Execution Time > TTL: Watchdog Lock Renewal Mechanism

雖然我們設定了合理的 TTL，但若業務遭遇未預期的長 I/O 阻塞或 JVM 嚴重 GC，鎖依然會提前過期。

為解決此問題，Java 生態著名的 **Redisson** 框架引入了 **Watchdog（看門狗）** 機制：
1. 當加鎖成功且未手動指定 leaseTime 時，Redisson 預設給予 30 秒 TTL。
2. 背景啟動一個基於 Netty `HashedWheelTimer` 的守護定時任務，每隔 `TTL / 3`（即 10 秒）向 Redis 發送續約 Lua 腳本（`pexpire`）。
3. 只要業務執行緒仍在運行，鎖就會被不斷延長；一旦業務完成解鎖或 Pod 崩潰，Watchdog 停止運作，鎖將在 30 秒後自然過期。

```mermaid
%%{init: {'themeVariables': { 'fontSize': '16px' }}}%%
sequenceDiagram
    autonumber
    participant Thread as Business Thread
    participant WD as Background Watchdog (Timer)
    participant Redis as Redis Server

    Thread->>Redis: SET lock uuid NX PX 30000 (Lock acquired)
    Thread->>WD: Start renewal timer (triggers every 10s)
    Note over Thread: Executing long-running task...
    
    loop While business logic is running
        WD->>Redis: PEXPIRE lock 30000 (Reset TTL to 30s)
        Redis-->>WD: 1 (Renewal successful)
    end

    Thread->>Redis: Execute Lua safe unlock
    Thread->>WD: Stop timer task
```

---

#### 5.2 Dual-Locking Issue Caused by Redis Asynchronous Master-Slave Replication

Redis 的主從複製（Replication）是 **非同步（Asynchronous）** 的。這在故障切換（Failover）時會引發邊界風險：

```mermaid
%%{init: {'themeVariables': { 'fontSize': '16px' }}}%%
sequenceDiagram
    autonumber
    actor A as Pod A
    actor B as Pod B
    participant Master as Redis Master
    participant Slave as Redis Replica (Slave)

    A->>Master: 1. SET lock uuid_a NX PX 30000
    Master-->>A: OK (Pod A acquires lock)
    Note over Master: Master crashes before replicating the key to Slave
    Note over Slave: Sentinel / Cluster promotes Slave to new Master
    B->>Slave: 2. SET lock uuid_b NX PX 30000 (Requests lock from new Master)
    Slave-->>B: OK (Pod B also acquires lock)
    Note over A,B: Both Pods hold the same lock in the critical section simultaneously
```

> **關於 Redlock 演算法與爭論**：
> 為了解決主從切換帶來的安全性漏洞，Redis 官方提出了 **Redlock 演算法**（向 N 個獨立 Master 以多數決 Quorum 加鎖）。隨後分散式系統權威 **Martin Kleppmann** 撰文指出，在非同步網路、時鐘漂移（Clock Drift）與 JVM GC 停頓下，Redlock 依然無法提供嚴格的正確性保證。
{:.block-warning}

#### Practical Selection Recommendations
- **一般高並發業務（容許極罕見並發重複，追求高吞吐與極低延遲）**：
  **Redis `SET NX PX` + Lua 腳本**（或直接採用 Redisson `RLock`）是最佳平衡解。
- **嚴格金融級業務（絕對不容許任何重複執行，如金流對帳、資金轉帳）**：
  應採用基於 Raft / Paxos 強一致性共識協定的協調者（如 **etcd**、**ZooKeeper**），或在資料庫層搭配樂觀鎖（`WHERE version = @old_version`）做最終資料校驗。

---

### 6. Conclusion & Next Steps

> **總結**：使用 Redis 實作分散式鎖時，務必遵守三大鐵律：
> 1. **原子加鎖**：使用原生 `SET key value NX PX`（Spring 的 `setIfAbsent(k, v, timeout)`），拒絕拆分呼叫。
> 2. **安全解鎖**：搭配專屬 UUID Token 與 Lua 腳本，核對身分後才刪除，拒絕裸 `delete()`。
> 3. **防禦性設計**：善用 Java `AutoCloseable` 保證解鎖；若專案有複雜的重入鎖、公平鎖或自動續約需求，可進一步引入成熟的 **Redisson** 框架。
{:.block-tip}

> 後續可以延伸研究的方向：
> 1. **Redisson 原始碼解析**：深入理解 Netty 時間輪 Watchdog 與可重入鎖（Hash 結構）的 Lua 實作。
> 2. **ZooKeeper / etcd 分散式鎖對比**：學習基於 Ephemeral Sequential Node 與 Lease 租約的 CP 強一致鎖。
> 3. **資料庫樂觀鎖與分散式鎖的雙層防禦架構**。
{:.block-warning}

---

### References

- [Redis Official Documentation: Distributed Locks with Redis](https://redis.io/docs/latest/develop/use/patterns/distributed-locks/)
- [Spring Data Redis Documentation: RedisTemplate](https://docs.spring.io/spring-data/redis/reference/redis/template.html)
- [Martin Kleppmann: How to do distributed locking (2016)](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
- [Salvatore Sanfilippo (antirez): Is Redlock safe? (2016)](http://antirez.com/news/101)
- [Redisson Official Documentation](https://redisson.org/)

---

> ##### Last Edit
> 09-08-2026 23:30
{:.block-warning}