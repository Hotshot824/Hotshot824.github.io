---
title: "IoT | ChirpStack Gateway Bridge Introduction"
author: Benson Hsu
date: 2026-12-09
category: Jekyll
layout: post
mermaid: true
tags: [lorawan, chirpstack, mqtt, iot]
---

> **ChirpStack Gateway Bridge** 是開源 LoRaWAN Network Server 生態系（[ChirpStack]）中的關鍵協議轉換層。它負責將各種 LoRaWAN Gateway 的封包轉發協議（如 Semtech UDP Packet Forwarder、Basics Station、ChirpStack Concentratord）轉換為統一的標準資料格式（Protobuf 或 JSON），並透過 **MQTT** 與 ChirpStack 後端溝通。
{:.block-tip}

> 在進入這篇文章之前，如果你還不熟悉 MQTT 的 Publish/Subscribe 與 Topic 機制，建議可以先參考上一篇：[MQTT Introduction]
{:.block-warning}

> Reference: [ChirpStack Docs], [ChirpStack Gateway Bridge]

---

### 1. Why Do We Need a Gateway Bridge?

> **核心痛點**：LoRaWAN Gateway 硬體與韌體百百種，各自說著不同的 Packet Forwarder 協議（且傳統 UDP 協議既無加密也不易水平擴展）；而 ChirpStack Network Server 只想專注處理 LoRaWAN MAC 層、去重（De-duplication）與加解密，不應該與各家 Gateway 的底層連線細節耦合。
{:.block-tip}

在一個典型的 LoRaWAN 網路中，資料從終端感測器（End-Device）送到應用後端，必須經過三個主要層級：

1. **LoRaWAN Gateway**：接收空中（Over-the-Air）的 LoRa RF 封包，並透過 IP 網路轉發出去。Gateway 本身**不解密**也不理解 LoRaWAN 應用資料，它只是一個「RF 轉 IP 的轉發器（Packet Forwarder）」。
2. **ChirpStack Gateway Bridge**：站在 Gateway 與 ChirpStack 之間的**協議翻譯官（Protocol Abstraction Layer）**。南向（Southbound）對接 Gateway 協議，北向（Northbound）對接 MQTT Broker。
3. **ChirpStack（Network Server & Application Core）**：整個 LoRaWAN 網路的大腦（ChirpStack v4 已將早期的 Network Server 與 Application Server 整合為單一核心服務），負責設備入網驗證（OTAA/ABP）、多閘道器重複封包去重（De-duplication）、MAC 指令排程、Payload 加解密，並將最終資料透過 Integration（MQTT / HTTP / gRPC / Cloud）送給業務系統。

整體端到端架構與常見的幾種閘道器連線路徑，可直接對照 [ChirpStack Architecture] 官方架構圖（含 Semtech UDP、Basics Station 與 MQTT Forwarder 三種接入方式）：

![ChirpStack Overall Architecture](/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/1.svg)

> 從官方架構圖可以看出，無論閘道器走哪種南向協議，**最終都會匯流進 MQTT Broker 再交給 ChirpStack 核心處理**；差別只在於「協議轉換這件事，是由雲端的 Gateway Bridge 做，還是由閘道器本機的 Bridge / MQTT Forwarder 做」
{:.block-warning}

---

### 2. Deployment Topologies: Edge vs. Cloud

> ChirpStack Gateway Bridge 的設計非常彈性，它可以安裝在 **Gateway 本機（Edge）**，也可以集中部署在 **雲端伺服器（Cloud）**。這兩種架構對網路安全性與維運方式有截然不同的影響。
{:.block-tip}

根據 [ChirpStack Gateway Bridge] 官方文件，實務上有兩種常見的部署拓撲：

```mermaid
%%{init: {'themeVariables': { 'fontSize': '15px' }}}%%
flowchart TB
    classDef box fill:#eef2ff,stroke:#818cf8,stroke-width:1.5px,color:#111827,padding:10px

    subgraph Edge ["On-Gateway (Edge)"]
        direction LR
        PF_A["<div style='width:150px;text-align:center'>Packet Forwarder<br/>(on Gateway)</div>"] -->|"Loopback 127.0.0.1:1700"| GB_A["<div style='width:150px;text-align:center'>Gateway Bridge<br/>(on Gateway)</div>"]
        GB_A -->|"WAN: MQTT TLS 8883"| MQTT_A["<div style='width:150px;text-align:center'>MQTT Broker</div>"]
        MQTT_A <--> CS_A["<div style='width:150px;text-align:center'>ChirpStack</div>"]
    end

    subgraph Cloud ["Centralized (Cloud)"]
        direction LR
        PF_B["<div style='width:150px;text-align:center'>Packet Forwarder<br/>(on Gateway)</div>"] -->|"WAN: UDP 1700 / WSS"| GB_B["<div style='width:150px;text-align:center'>Gateway Bridge<br/>(in Cloud)</div>"]
        GB_B -->|"LAN / Local: MQTT 1883"| MQTT_B["<div style='width:150px;text-align:center'>MQTT Broker</div>"]
        MQTT_B <--> CS_B["<div style='width:150px;text-align:center'>ChirpStack</div>"]
    end

    Edge ~~~ Cloud
    style Edge fill:none,stroke:none
    style Cloud fill:none,stroke:none
    class PF_A,GB_A,MQTT_A,CS_A,PF_B,GB_B,MQTT_B,CS_B box
```

#### 2.1 On-Gateway Deployment（部署於閘道器本機）

將 Gateway Bridge 直接安裝在 Gateway 的 Linux 作業系統上（例如使用 [ChirpStack Gateway OS] 或 `.deb` / `.ipk` 套件）：

- **本機通訊**：Packet Forwarder 與 Gateway Bridge 之間透過 `127.0.0.1`（或本機 IPC）溝通，不經過外部網路。
- **跨網域傳輸（WAN）**：Gateway Bridge 直接與雲端的 MQTT Broker 建立 **MQTT over TLS（Port 8883）** 長連線，並可搭配帳號密碼或 Client Certificate 做雙向認證。
- **優點**：徹底解決傳統 Semtech UDP 明文傳輸與無認證的風險；斷線重連與 Gateway 在線狀態（Retained Message / LWT）也由 MQTT 原生處理。

#### 2.2 Centralized / Cloud Deployment（集中部署於雲端）

將 Gateway Bridge 部署在雲端主機或 Docker Compose 中（與 MQTT Broker、ChirpStack 放在同一套基礎設施內）：

- **跨網域傳輸（WAN）**：Gateway 必須直接透過公網或專線，把 Packet Forwarder 的封包送到雲端 Gateway Bridge 的監聽埠。
- **適用場景**：許多商用封閉型 Gateway 不允許使用者自行安裝第三方程式，只提供網頁介面讓你填寫 Packet Forwarder 的目標 Server IP。
- **安全性注意**：如果 Gateway 只支援傳統 **Semtech UDP**，直接讓 UDP 1700 暴露在公網上會有封包未加密與偽造風險，實務上建議改用 **Semtech Basics Station（WebSocket + TLS）**，或搭配 **VPN（如 WireGuard / IPsec）** 保護通道。

---

### 3. Southbound Protocols: Gateway → Gateway Bridge

> 在 chirpstack-gateway-bridge.toml 設定檔中，南向協議由 [backend] 區塊的 type 決定。ChirpStack Gateway Bridge 目前支援三種 Backend：semtech_udp、basic_station 與 concentratord。
{:.block-tip}

#### 3.1 Semtech UDP Packet Forwarder (`type = "semtech_udp"`)

這是最經典、幾乎所有市售 LoRaWAN Gateway 都內建支援的事實標準協議（相容 v1 / v2 規格，亦支援如 Kerlink iBTS 等延伸格式），預設使用 **UDP Port 1700**。

Gateway 端通常在 `global_conf.json` / `local_conf.json` 設定指向 Gateway Bridge：

```
"gateway_conf": {
  "gateway_ID": "AA555A0000000000",
  "server_address": "127.0.0.1",
  "serv_port_up": 1700,
  "serv_port_down": 1700
}
```

Gateway Bridge 端則在 `chirpstack-gateway-bridge.toml` 綁定 UDP 監聽埠：

```
[backend]
type = "semtech_udp"

[backend.semtech_udp]
udp_bind = "0.0.0.0:1700"
```

##### Semtech UDP 的 6 種核心封包類型

由於 UDP 本身無連線（Connectionless），且 Gateway 常位於防火牆或 NAT 後方，Semtech UDP 透過以下六種封包完成上行、保活與下行控制：

| Packet Type | Direction | Purpose |
| :--- | :--- | :--- |
| **`PUSH_DATA`** | Gateway → Bridge | 傳送上行收到的 LoRa RF 封包（含 RSSI、SNR、頻率等 metadata）與 Gateway 統計資訊（`stat`） |
| **`PUSH_ACK`** | Bridge → Gateway | 確認已收到 `PUSH_DATA` |
| **`PULL_DATA`** | Gateway → Bridge | 週期性心跳保活封包，同時用來維持 NAT 映射，讓伺服器知道可以往哪個 IP/Port 下發指令 |
| **`PULL_ACK`** | Bridge → Gateway | 確認收到 `PULL_DATA` 心跳 |
| **`PULL_RESP`** | Bridge → Gateway | 下發要讓 Gateway 透過無線電發射出去的 Downlink 封包與排程參數（頻率、發射功率、時間戳） |
| **`TX_ACK`** | Gateway → Bridge | Gateway 嘗試發射 Downlink 後回報結果（成功，或錯誤如 `TOO_LATE` / `TOO_EARLY` / `COLLISION`） |

下面用 Sequence Diagram 完整呈現一筆 **Uplink（上行）** 與 **Downlink（下行）** 如何貫穿 `Gateway -> Bridge -> MQTT Broker -> ChirpStack`：

```mermaid
%%{init: {
  'theme': 'base',
  'themeVariables': {
    'fontSize': '15px',
    'primaryColor': '#eef2ff',
    'primaryTextColor': '#111827',
    'primaryBorderColor': '#4f46e5',
    'lineColor': '#3b82f6',
    'secondaryColor': '#e0e7ff',
    'tertiaryColor': '#f8fafc',
    'noteBkgColor': '#eef2ff',
    'noteTextColor': '#1e3a8a',
    'noteBorderColor': '#818cf8',
    'actorBkg': '#eef2ff',
    'actorBorder': '#4f46e5',
    'actorTextColor': '#111827',
    'signalColor': '#3b82f6',
    'signalTextColor': '#111827'
  }
}}%%
sequenceDiagram
    autonumber
    participant Dev as End-Device
    participant GW as LoRaWAN Gateway<br/>(Semtech UDP)
    participant Bridge as Gateway Bridge
    participant MQTT as MQTT Broker
    participant CS as ChirpStack

    Note over GW,Bridge: Keep-Alive Loop (NAT Traversal)
    GW->>Bridge: PULL_DATA (UDP 1700)
    Bridge-->>GW: PULL_ACK

    Note over Dev,CS: Uplink Flow
    Dev->>GW: LoRa RF Uplink Frame
    GW->>Bridge: PUSH_DATA (PHYPayload + RX metadata)
    Bridge-->>GW: PUSH_ACK
    Bridge->>MQTT: PUBLISH gateway/<id>/event/up
    MQTT->>CS: Deliver Uplink Event

    Note over Dev,CS: Downlink Flow (e.g., Class A RX1/RX2)
    CS->>MQTT: PUBLISH gateway/<id>/command/down
    MQTT->>Bridge: Deliver Downlink Command
    Bridge->>GW: PULL_RESP (TX parameters + payload)
    GW->>Dev: LoRa RF Downlink Frame
    GW-->>Bridge: TX_ACK (TX result / error code)
    Bridge->>MQTT: PUBLISH gateway/<id>/event/ack
    MQTT->>CS: Deliver TX Ack Event
```

> 這個時序圖有個關鍵設計：**Class A 設備的下行視窗（RX1 / RX2）對時間精準度要求極高**（通常是 Uplink 結束後 1 秒或 2 秒）。因此 Bridge 在轉發 event/up 時會把 Gateway 的內部時序資訊（context）一起帶給 ChirpStack；ChirpStack 排程 Downlink 時再把該 context 原封不動透過 command/down 送回給 Gateway，才能精準命中設備醒來的瞬間。
{:.block-warning}

#### 3.2 Semtech Basics Station (`type = "basic_station"`)

**Basics Station** 是 Semtech 推出的新一代 Packet Forwarder 協議，旨在取代老舊的 UDP 協議：

- **傳輸協議**：改用基於 TCP 的 **WebSockets（`ws://` / `wss://`）** 承載 JSON 格式訊息。
- **LNS 與 CUPS**：支援 LNS（LoRaWAN Network Server）WebSocket 資料通道與 CUPS（Configuration and Update Server）管理通道。
- **安全認證**：原生支援 TLS Server 驗證與 **TLS Client 雙向認證**（Gateway Bridge 可直接從 Client Certificate 的 Common Name (CN) 驗證 HEX 格式的 Gateway ID）。
- **適用場景**：當 Gateway Bridge 部署在雲端、Gateway 散落在公網環境時，Basics Station 是比裸跑 Semtech UDP 更安全穩固的選擇。

```
[backend]
type = "basic_station"

[backend.basic_station]
bind = "0.0.0.0:3001"
```

#### 3.3 ChirpStack Concentratord (`type = "concentratord"`)

**ChirpStack Concentratord** 是 ChirpStack 官方用 Rust 開發的硬體抽象守護進程（Daemon），直接運行在 Gateway 上並控制 LoRa Concentrator 晶片（如 SX1301、SX1302/SX1303 或 2.4GHz 晶片）：

- **通訊機制**：透過本機 **ZeroMQ（`ipc://`）** 暴露統一 API，讓同台 Gateway 上的多個應用或服務能共享無線電硬體資源，而不必各自直接操作底層 SPI/USB 驅動。
- **多服務共享**：如下方官方架構圖所示，Concentratord 對下封裝 Semtech HAL，對上透過 ZeroMQ 可同時對接 `ChirpStack MQTT Forwarder`、`ChirpStack UDP Forwarder`（或 Gateway Bridge）以及第三方監控應用。
- **適用場景**：搭配使用 [ChirpStack Gateway OS] 的嵌入式閘道器本機部署。

![ChirpStack Concentratord Architecture](/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/6.svg)

#### 3.4 Southbound Backends Comparison

| Backend | Transport Protocol | Encryption / Auth | Typical Location | Pros & Cons |
| :--- | :--- | :--- | :--- | :--- |
| **`semtech_udp`** | UDP (Port 1700) | 無內建加密與認證 | 本機或內網 / VPN | 相容性最高，但跨公網裸奔有安全風險且受限於 NAT |
| **`basic_station`** | WebSocket / WSS (TCP) | 原生支援 TLS 與雙向憑證認證 | 跨公網連至雲端 Bridge | 現代化、防火牆友善、安全性高；需 Gateway 韌體支援 |
| **`concentratord`** | ZeroMQ (`ipc://`) | 本機 IPC 隔離 | Gateway 本機 | 效能佳、硬體抽象徹底、可多服務共享無線電模組 |

---

### 4. Northbound Protocols: Gateway Bridge → MQTT Broker → ChirpStack

> 當 Gateway Bridge 收到南向封包並完成翻譯後，北向介面預設透過 **MQTT Broker**（如 Mosquitto、EMQX）與 ChirpStack 交換訊息。這個設計讓 **N 台 Gateway 與多實例 ChirpStack 之間完全解耦**。
{:.block-tip}

#### 4.1 MQTT Topic 設計與 Multi-Region Routing

在 `chirpstack-gateway-bridge.toml` 的 `[integration.mqtt]` 區塊中，透過 Go Template 定義三類核心 Topic：

{% raw %}
```
[integration.mqtt]
event_topic_template   = "gateway/{{ .GatewayID }}/event/{{ .EventType }}"
state_topic_template   = "gateway/{{ .GatewayID }}/state/{{ .StateType }}"
command_topic_template = "gateway/{{ .GatewayID }}/command/#"
state_retained         = true
```
{% endraw %}

在 **ChirpStack v4** 中，為了讓單一 MQTT Broker 能同時服務多個不同頻段（Region）的 Gateway，通常會在 Topic 最前方加上 **Region Prefix**（例如 `eu868/`、`us915_0/`、`as923/`），並與 `chirpstack.toml` 內的 `[regions.gateway.backend.mqtt]` `topic_prefix` 對應：

![ChirpStack Multi-Region Single Broker](/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/2.svg)

如果不想在 Topic 上加上 Region Prefix，另一種官方架構則是**為每個 Region 各自部署獨立的 MQTT Broker**（由 Network 層隔離，而非 Topic 命名空間隔離）：

![ChirpStack Multi-Region Separate Brokers](/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/3.svg)

> 上圖中的 us915_0 代表使用 US915 頻段的前 8 個頻道（Sub-band 0），這個前綴可由管理者自訂，只要 Gateway Bridge / MQTT Forwarder 與 chirpstack.toml 設定一致即可。
{:.block-tip}

| Direction | Topic Pattern | Message Types | Description |
| :--- | :--- | :--- | :--- |
| **Gateway → ChirpStack** | `[<region>/]gateway/<gateway_id>/event/<event>` | `up`、`stats`、`ack`、`exec` | 上行 RF 封包、閘道器統計資訊、下行發射回執（TX ACK）、指令執行結果 |
| **Gateway → ChirpStack** | `[<region>/]gateway/<gateway_id>/state/<state>` | `conn` | 閘道器連線狀態，搭配 `state_retained = true` 讓新連線的訂閱者立刻掌握 Gateway 上下線狀態 |
| **ChirpStack → Gateway** | `[<region>/]gateway/<gateway_id>/command/<cmd>` | `down` | ChirpStack 下發給特定 Gateway 排程發射的 Downlink 指令 |

實務上在除錯時，可以直接用 `mosquitto_sub` 訂閱單一 Gateway 的所有事件與指令流：

```bash
mosquitto_sub -t "+/gateway/0016c001f153a14c/#" -v
```

#### 4.2 Serialization Formats: Protobuf vs. JSON

Gateway Bridge 在 MQTT Payload 上支援兩種序列化格式（由 `marshaler` 參數控制）：

1. **Protobuf（Protocol Buffers，預設 / 生產環境推薦）**：依據 ChirpStack `gw.proto` 定義進行二進位編碼，封包體積小、解析速度快、具備強型別 Schema，非常適合頻寬敏感的行動網路（4G/LTE Backhaul）Gateway。
2. **JSON（除錯推薦）**：依據 Protobuf-to-JSON 規範映射成可讀文字，方便開發者用 `mosquitto_sub` 直接觀察封包欄位內容。

以下是一筆 **`event/up`**（Uplink 事件）的 JSON Payload 範例（源自官方文件）：

```
{
  "phyPayload": "gKb+agGABQABOIc6cwQ=",
  "txInfo": {
    "frequency": 867300000,
    "modulation": {
      "lora": {
        "bandwidth": 125000,
        "spreadingFactor": 7,
        "codeRate": "CR_4_5"
      }
    }
  },
  "rxInfo": {
    "gatewayId": "0016c001f153a14c",
    "uplinkId": 7895,
    "time": "2022-08-03T14:37:43.383634108Z",
    "rssi": -52,
    "snr": 13.75,
    "context": "xwx0GQ=="
  }
}
```

幾個值得注意的欄位：
- **`phyPayload`**：Base64 編碼的原始 LoRaWAN 實體層封包（此時仍是**加密狀態**，Gateway Bridge 不會也不能解密它）。
- **`txInfo`**：該封包被接收時的射頻調變參數（頻率 867.3 MHz、頻寬 125 kHz、SF7、CR 4/5）。
- **`rxInfo`**：Gateway 接收品質指標（RSSI、SNR）與用於對齊下行時間視窗的 `context`。

#### 4.3 不要混淆：`gateway/...` vs. `application/...` MQTT Topics

初學 ChirpStack 時最常混淆的是 MQTT Broker 上同時存在兩種 Topic 命名空間：

```mermaid
%%{init: {'themeVariables': { 'fontSize': '15px' }}}%%
graph LR
    Bridge["Gateway Bridge"] -->|"1. Encrypted PHYPayload<br/>[region/]gateway/&lt;gw_id&gt;/event/up"| Broker((MQTT Broker))
    Broker -->|"2. Raw LoRaWAN Frames"| CS["ChirpStack<br/>(Deduplicate + MIC + Decrypt)"]
    CS -->|"3. Decoded App Data<br/>application/&lt;app_id&gt;/device/&lt;dev_eui&gt;/event/up"| Broker
    Broker -->|"4. Business Payload"| App["Your Application"]
```

- **`gateway/...`（Gateway Bridge ↔ ChirpStack）**：傳輸的是**未解密的原始 LoRaWAN 封包**。如果同一筆設備訊號同時被 3 台 Gateway 收到，這個 Topic 上會出現 3 則不同的 Gateway 上行訊息。
- **`application/...`（ChirpStack → 業務應用）**：ChirpStack 收到多台 Gateway 的資料後，會先進行 **De-duplication（去重）**、**MIC 校驗**、用 `AppSKey` **解密**並執行 Device Codec 解碼，最後才發布**乾淨且已解碼的 JSON 資料**到 `application/<app_id>/device/<dev_eui>/event/up`。

---

### 5. ChirpStack Gateway Bridge vs. ChirpStack MQTT Forwarder

> 在現代化的 ChirpStack v4 文件架構中，你還會看到另一個名稱很像的元件：**ChirpStack MQTT Forwarder**。兩者角色高度重疊，但設計定位與適用場景不同。
{:.block-tip}

| Feature | ChirpStack Gateway Bridge | ChirpStack MQTT Forwarder |
| :--- | :--- | :--- |
| **Implementation** | Go 語言實作，功能完整 | Rust 語言實作，極度輕量化 |
| **Deployment Location** | **Gateway 本機** 或 **雲端伺服器** | 專為 **Gateway 本機** 資源受限環境設計 |
| **Supported Backends** | `semtech_udp`、`basic_station`、`concentratord` | `concentratord`、`semtech_udp`（不支援 Basics Station） |
| **Cloud Integrations** | Generic MQTT、Azure IoT Hub 等 | Generic MQTT（直接發送標準 ChirpStack MQTT 格式） |
| **When to Choose?** | 1. 雲端集中式接收多台 Gateway（尤其 Basics Station / 舊型 UDP Gateway）<br/>2. 需要對接特殊雲端 Bridge | 1. 自行維護或使用 ChirpStack Gateway OS 的邊緣閘道器<br/>2. 希望直接在 Gateway 上以最低資源占用直連 MQTT Broker |

如果你選用 `LoRa Hardware -> ChirpStack Concentratord -> ChirpStack MQTT Forwarder -> MQTT Broker -> ChirpStack` 這條現代化路徑，由於 MQTT Forwarder 已經直接輸出 ChirpStack 標準 MQTT Topic 與 Protobuf/JSON 格式，**雲端就不需要再額外部署一套 Gateway Bridge**。

官方文件中針對 **ChirpStack MQTT Forwarder** 提供了兩種閘道器端接法：

<div style="display: flex; flex-direction: row; align-items: center;">
    <img src="/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/4.svg"
    alt="ChirpStack MQTT Forwarder with Concentratord"
    width="50%" height="50%">
    <img src="/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/5.svg"
    alt="ChirpStack MQTT Forwarder with Semtech UDP"
    width="50%" height="50%">
</div>

---

### 6. Conclusion

> 理解 Gateway -> Gateway Bridge -> MQTT Broker -> ChirpStack 的邊界與協議分工，是設計穩定、安全且可擴展的 LoRaWAN 基礎設施的第一步。
{:.block-tip}

我們可以用四個層次總結整個通訊架構：

1. **分層解耦**：Gateway 只管 RF 轉發；Gateway Bridge 負責翻譯雜亂的南向協議；ChirpStack 專注於 LoRaWAN MAC 協定、去重與安全加解密；中間由 MQTT Broker 承擔非同步訊息匯流排。
2. **南向協議選擇**：舊設備或內網環境用 **Semtech UDP**；跨公網連雲端 Bridge 優先選 **Basics Station（WSS + TLS）**；自建閘道器系統則可採用 **Concentratord（ZeroMQ）**。
3. **北向標準化**：透過 `[<region>/]gateway/<id>/event|command|state/...` 搭配 **Protobuf**（生產）或 **JSON**（除錯），讓多頻段與多閘道器管理維持高度一致性。
4. **安全邊界**：永遠避免讓未加密的 Semtech UDP 直接裸奔在公網；優先將 Gateway Bridge / MQTT Forwarder 部署於 Gateway 端走 **MQTT over TLS**，或以 Basics Station / VPN 保護回傳鏈路（Backhaul）。

---

### Reference

- [ChirpStack Docs]
- [ChirpStack Architecture]
- [ChirpStack Gateway Bridge]
- [ChirpStack Gateway Bridge Backends]
- [ChirpStack Gateway Bridge MQTT Integration]
- [ChirpStack MQTT Forwarder]
- [ChirpStack Concentratord]

[MQTT Introduction]: /jekyll/2026-07-08-MQTT_introduction.html
[ChirpStack]: https://www.chirpstack.io/
[ChirpStack Docs]: https://www.chirpstack.io/docs/index.html
[ChirpStack Architecture]: https://www.chirpstack.io/docs/architecture.html
[ChirpStack Gateway Bridge]: https://www.chirpstack.io/docs/chirpstack-gateway-bridge/
[ChirpStack Gateway Bridge Backends]: https://www.chirpstack.io/docs/chirpstack-gateway-bridge/backends/
[ChirpStack Gateway Bridge MQTT Integration]: https://www.chirpstack.io/docs/chirpstack-gateway-bridge/integrations/mqtt.html
[ChirpStack Gateway OS]: https://www.chirpstack.io/docs/chirpstack-gateway-os/
[ChirpStack MQTT Forwarder]: https://www.chirpstack.io/docs/chirpstack-mqtt-forwarder/
[ChirpStack Concentratord]: https://www.chirpstack.io/docs/chirpstack-concentratord/

> ##### Last Edit
> 12-09-2026 20:45
{: .block-warning }