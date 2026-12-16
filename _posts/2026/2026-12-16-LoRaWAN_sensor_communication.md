---
title: "IoT | LoRaWAN and Wireless Sensor Communication"
author: Benson Hsu
date: 2026-12-16
category: Jekyll
layout: post
tags: [iot, lorawan, sensor, wireless, chirpstack]
---

> 農田裡的感測器每 30 分鐘回報一次溫度，平常都在休眠。如果我們從後端把回報週期改成 10 分鐘，裝置什麼時候才會收到指令？這篇文章從感測器的連網選擇開始，沿著同一筆資料看 LoRaWAN 如何入網、上報溫度，以及 ChirpStack 如何把指令送回裝置。
{:.block-tip}

> 本文以 LoRaWAN 1.0.3 的基本機制和金鑰名稱為例。不同版本的安全細節、地區頻率與實作可能不同，部署時應對照裝置版本、區域參數與當地法規。
{:.block-warning}

---

### 1. Sensor Wireless Communication

> **選型重點**：先確認裝置需要的距離、電池壽命、資料量與回應速度，再比較網路建置與維護成本。
{:.block-tip}

假設我們要在農田放置溫溼度感測裝置，每 30 分鐘回報一次資料。這個裝置不需要傳送影片，但可能離建築物很遠，而且不方便經常更換電池。相對地，室內設備可能已有電源和 Wi-Fi，也可能需要經常接收控制指令。兩者適合的無線技術不一定相同。

選擇時可以先問幾個問題：裝置離網路入口多遠？每次需要傳多少資料、多常傳？可以容忍多久的下行延遲？現場有沒有電源、網路覆蓋與維運能力？

| Wireless Technology | Use Cases and Advantages | Limitations and Trade-offs |
| :--- | :--- | :--- |
| **LoRaWAN** | 農業、環境監測、智慧電表；低功耗、廣域、可自建網路 | 資料量與傳輸頻率受限，下行時機受裝置類別影響；自建時需要維護網路 |
| **Wi-Fi** | 室內設備、較大資料量；既有基礎設施普及，傳輸能力較高 | 涵蓋範圍有限；對需要長時間電池供電的裝置，耗電可能是限制 |
| **Bluetooth Low Energy（BLE）** | 穿戴裝置、鄰近手機或 Gateway 的感測器；低功耗且手機支援普遍 | 通常適合短距離；送到遠端後端時常需要手機或 Gateway 轉送 |
| **Zigbee** | 智慧家庭與樓宇自動化；可透過 Mesh 網路的路由節點擴展涵蓋範圍 | 需要協調器與適當的路由節點配置；網路部署及維護較複雜 |
| **NB-IoT** | 分散式電表、環境監測；使用業者的蜂巢式低功耗廣域網路 | 低資料速率、延遲及當地業者涵蓋需要評估，也可能產生服務費用 |
| **LTE-M** | 廣域感測與移動裝置；使用蜂巢式網路，適合部分需要較多資料或移動性的情境 | 業者支援與服務費用因地區而異；仍需依裝置和傳輸方式評估耗電 |

這些名稱所涵蓋的協定層級不完全相同，但都可以作為**終端裝置對外無線連網的方案**來比較。距離、電池壽命和成本也不是固定值，會受到環境、訊號、傳輸頻率、裝置設計與服務方案影響。蜂巢式方案通常使用授權頻譜；LoRaWAN 通常使用免執照頻譜，並可依需求使用既有網路或自行部署。參考 [GSMA IoT 連線選擇]。

農田裡的感測器如果只需定期回報少量資料，LoRaWAN 值得考慮；但如果裝置需要持續傳輸大量資料或立即接收控制指令，就應優先評估其他方案。室內若已有穩定電源和無線網路，也不一定需要額外建置 LoRaWAN Gateway。

---

### 2. What Is LoRaWAN?

> **核心概念**：LoRa 負責將資料調變成無線訊號；LoRaWAN 定義裝置如何加入網路、交換訊息及保護資料。傳輸參數則決定速度、接收能力與 airtime 之間的取捨。
{:.block-tip}

#### 2.1 LPWAN and Design Goals

**LPWAN（Low-Power Wide-Area Network）** 是一類針對低功耗、廣域、低資料量連線設計的網路技術。LoRaWAN、NB-IoT 和 LTE-M 都是這類問題的解法，但各自使用不同的無線網路和部署方式。

以農田感測器為例，如果每 30 分鐘只需上報一次數值，裝置可以在兩次傳輸之間休眠，而不需要持續維持高速連線。這有助於降低平均耗電，但電池壽命仍取決於休眠電流、發射功率、傳輸時間和回報頻率。低功耗也不是免費得到的：LoRaWAN 對資料量、下行時機與延遲都有取捨。

#### 2.2 LoRa and LoRaWAN

初學時最容易混淆的是 **LoRa** 和 **LoRaWAN**：

- **LoRa**：一種無線實體層調變技術，負責無線訊號如何傳送。
- **LoRaWAN**：建立在相容無線傳輸之上的協定與網路架構，定義裝置入網、資料訊息、裝置類別與安全等機制。

例如裝置準備上報溫度時，LoRaWAN 先依協定建立資料訊息，加入裝置位址、計數器和完整性驗證等資訊；接著無線電使用 LoRa 調變，將訊息轉成無線訊號。Gateway 收到訊號後，再將對應的 LoRaWAN 封包轉交後端處理。

因此，兩台裝置使用 LoRa 無線電交換資料，不代表它們一定使用 LoRaWAN；也可以使用其他自行設計的通訊方式。反過來說，LoRaWAN 的重點不只在調變，還包括裝置如何入網、收發訊息及保護資料。相關定義可參考 [LoRa Alliance 開發者文件]。

#### 2.3 How LoRa Modulates Signals

LoRa 使用 **Chirp Spread Spectrum（CSS，線性調頻展頻）** 技術。可以把 chirp 想成一段在一定頻寬內持續改變頻率的訊號；LoRa 以這些 chirp 表示資料。接收端根據訊號的頻率變化還原資訊，即使訊號較弱，也可能在符合接收條件時辨識出資料。

這種設計讓 LoRa 能在接收靈敏度和資料速率之間取捨，但不能保證封包一定送達。干擾、遮蔽物、天線與碰撞都可能造成遺失。關於調變原理可參考 [Semtech LoRa 與 LoRaWAN]。

#### 2.4 Spreading Factor, Bandwidth, and Airtime

**Airtime** 是一個封包從開始到結束占用無線頻道的時間。即使感測器每次都傳相同的溫度資料，只要改變無線參數，發送時間就可能不同。

| Parameter | Purpose and Trade-offs |
| :--- | :--- |
| **Spreading Factor（SF）** | 控制每個 symbol 的展頻程度。在頻寬相同的條件下，較高的 SF 通常提高接收靈敏度，但傳輸較慢、airtime 較長。 |
| **Bandwidth（BW）** | 無線訊號使用的頻寬。在 SF 等條件相同時，較寬的頻寬可以縮短傳輸時間，但接收靈敏度也會改變。 |
| **Coding Rate（CR）** | 控制錯誤更正所加入的冗餘；較多冗餘有助於修復部分傳輸錯誤，但也增加傳輸時間。 |
| **Transmit Power** | 影響發射訊號強度與耗電；提高功率可能改善連線，但仍受裝置能力與當地法規限制。 |

例如，同一個 payload 使用相同頻寬與編碼設定時，**SF12 通常比 SF7 需要更長的 airtime**；它可能較適合訊號較弱的連線，但無線電也必須工作更久。因此，離 Gateway 近的裝置不需要一律使用最高 SF。實際參數仍取決於訊號品質、區域頻率規劃和網路設定。參考 [Spreading Factors] 與 [Modulation & Data Rate]。

LoRaWAN 可以透過 **ADR（Adaptive Data Rate）** 協助調整部分傳輸參數；它如何影響 airtime 與網路容量，會在第 5 章繼續說明。

> LoRaWAN 的距離不是保證值。建築物、地形、天線、干擾和區域頻率都會影響結果，實際部署仍需現場測試。
{:.block-warning}

---

### 3. LoRaWAN Network Architecture

> **資料路徑**：End Device 透過無線電送出資料，Gateway 負責轉送，後端再處理網路協定與應用資料。同一筆 uplink 可能被多個 Gateway 收到。
{:.block-tip}

LoRaWAN 常見的架構稱為 **Star-of-Stars**：終端裝置的無線訊號可以被一個或多個 Gateway 收到，Gateway 再透過 IP 網路將資料轉送到網路後端，而不是要求感測裝置彼此逐跳轉發。

![LoRaWAN 感測裝置、Gateway 與後端服務的資料路徑](/image/2026/12-16-LoRaWAN_sensor_communication/lorawan-network-architecture.png)

| Component | Responsibilities |
| :--- | :--- |
| **End Device** | 取得感測資料，並透過 LoRaWAN 發送與接收訊息 |
| **Gateway** | 接收裝置的無線封包並轉送到後端；依後端排程發送下行無線封包 |
| **Network Server** | 處理網路層功能，例如重複封包去重、訊息驗證、MAC 控制與下行排程 |
| **Join Server** | 處理支援的 OTAA 入網流程與相關金鑰作業 |
| **Application Server** | 處理應用資料，例如解密、依裝置格式解碼及交付應用程式 |

如果同一筆 uplink 被兩台 Gateway 收到，後端可以利用多份接收資訊處理重複訊息，並在需要下行時選擇合適的 Gateway。上圖是邏輯角色：實際產品可能將多個角色整合在同一個服務中，部署方式也可能不同。參考 [The Things Stack 架構]。

在 ChirpStack 生態系中，Gateway Bridge 可處理 Gateway 轉送協定和後端訊息格式之間的轉換。它位於 Gateway 與後端之間，與裝置到 Gateway 的 LoRaWAN 無線傳輸是不同階段；MQTT 也可以用於後端資料交換。可以搭配閱讀前一篇 [ChirpStack Gateway Bridge Introduction]({% post_url 2026/2026-12-09-ChirpStack_Gateway_Bridge_introduction %})。

---

### 4. Device Activation & Security

> **入網與安全**：OTAA 透過入網流程建立工作階段；ABP 預先設定工作階段。無論採用哪一種方式，都需要妥善管理金鑰與計數器。
{:.block-tip}

裝置在交換應用資料之前，需要有網路可以辨識的身分與工作階段安全資訊。LoRaWAN 提供兩種主要啟用方式：**OTAA** 和 **ABP**。

#### 4.1 OTAA: Over-the-Air Activation

**OTAA（Over-the-Air Activation）** 讓裝置透過無線訊息進行入網。以 1.0.3 為例，裝置事先具備 `DevEUI`、`AppEUI` 和根金鑰 `AppKey` 等資訊：

1. 裝置送出 **Join Request**，其中包含裝置識別資訊與 `DevNonce`，並以完整性驗證碼保護。
2. Gateway 將請求轉送給後端；後端驗證請求並建立所需的工作階段資訊。
3. 後端透過 Gateway 在適當的接收視窗送回 **Join Accept**。
4. 裝置成功處理回應後，雙方建立工作階段，之後才能交換一般資料訊息。

這個流程不是把根金鑰直接傳到空中；雙方使用既有的根金鑰與入網資訊產生工作階段金鑰。`DevNonce` 等入網狀態也必須依使用的協定版本正確管理。參考 [裝置啟用] 和 [LoRaWAN 安全機制]。

#### 4.2 ABP: Activation by Personalization

**ABP（Activation by Personalization）** 將裝置位址與工作階段金鑰預先設定到裝置及網路端，因此裝置不需要執行 OTAA 的 Join Request / Join Accept 流程。

| Aspect | OTAA | ABP |
| :--- | :--- | :--- |
| 啟用方式 | 透過無線入網流程建立工作階段 | 預先配置工作階段資訊 |
| 工作階段 | 成功重新入網時可建立新的工作階段 | 必須由部署者管理既有工作階段資訊 |
| 維護重點 | 根金鑰、入網資訊與 nonce 管理 | 金鑰和計數器的持久化、配置及更新 |

OTAA 通常是優先考慮的方式。ABP 雖然省去無線入網流程，但不是免除安全管理：例如裝置重啟後若任意重設計數器，可能導致封包被拒收，或造成安全問題。

#### 4.3 Keys, Integrity, and Frame Counters

以 LoRaWAN 1.0.3 的一般資料訊息為例：

- **`AppSKey`**：保護應用資料的加密與解密。
- **`NwkSKey`**：用於網路層的完整性驗證，也用於特定網路控制資料的加密。
- **MIC（Message Integrity Code）**：讓接收方驗證訊息完整性與來源是否持有對應金鑰；它不是應用資料的加密內容。
- **Frame Counter**：追蹤工作階段中的訊息，協助偵測重放攻擊。接收方需要正確保存與驗證計數器狀態。

應用資料加密不代表整個封包的所有欄位都不可見；Gateway 和網路端仍需部分資訊來轉送及處理封包。另外，LoRaWAN 1.1 的金鑰分工與 1.0.3 不完全相同，不能直接混用名稱。參考 [LoRaWAN 訊息格式]。

---

### 5. Data Transmission & Device Classes

> **收發重點**：LoRaWAN 支援雙向通訊，但裝置類別決定它何時能接收下行。接收機會越多，通常也需要讓無線電保持運作更久。
{:.block-tip}

#### 5.1 Uplink, Downlink, and Receive Windows

**Uplink** 是裝置往網路傳送，例如感測器上報溫度；**Downlink** 是網路往裝置傳送，例如調整回報週期。LoRaWAN 支援雙向通訊，但裝置何時能收到下行資料取決於它的類別。

以最基本的 **Class A** 為例，每次 uplink 後，裝置會依序安排兩個短暫接收視窗 **RX1** 和 **RX2**。如果在 RX1 成功收到有效的下行訊息，就不再開啟該次的 RX2；否則才進入 RX2。兩個視窗都結束後，裝置可以繼續休眠直到下一次需要通訊。

![Class A 裝置在 uplink 後的 RX1 和 RX2 接收視窗](/image/2026/12-16-LoRaWAN_sensor_communication/class-a-receive-windows.png)

例如感測器每 30 分鐘才 uplink 一次，後端在接收視窗結束後才產生的新指令，通常要等到裝置下次 uplink 後才有 Class A 下行機會。實際排程還受 Gateway 狀態、頻譜限制和網路政策影響。

#### 5.2 Confirmed and Unconfirmed Messages

- **Unconfirmed message**：接收方不需要對該訊息回傳 LoRaWAN ACK，適合可以容忍偶爾遺失的週期性感測資料。
- **Confirmed message**：要求接收方回傳 ACK。如果發送方沒有收到 ACK，可能依協定版本與設定重傳；原因可能是原訊息或 ACK 遺失。

ACK 表示協定層收到訊息，**不代表後端業務一定已處理成功**。對 uplink 過度使用 confirmed message 也會增加下行與可能的重傳，消耗 airtime 和電力。參考 [LoRaWAN 訊息格式]。

#### 5.3 Class A, B, and C

| Class | Downlink Receive Windows | Power and Use Cases |
| :--- | :--- | :--- |
| **A** | 每次 uplink 後的 RX1 / RX2 | 接收時間短，適合多數電池供電感測器；下行可能需要等待下一次 uplink |
| **B** | 保留 Class A 視窗，另外依網路 beacon 同步並定期開啟 ping slot | 提供額外下行機會，但需要接收 beacon 和定期喚醒 |
| **C** | 除發送等必要時段外，持續開啟接收 | 下行等待通常較短，但耗電較高，適合供電較充足的裝置 |

所有 LoRaWAN 裝置都必須支援 Class A；Class B 和 C 提供額外的接收方式。Class C 的持續接收也不代表網路或應用一定能保證即時控制。參考 [Device Classes]。

#### 5.4 Payload, Airtime, and ADR

資料訊息除了應用 payload，還包含裝置位址、計數器、完整性驗證等資訊，也可能包含 **MAC command**，供裝置與網路管理通訊參數。Payload 的可用大小會受到地區、資料速率和封包內容影響，不能假設所有裝置都能使用同一個上限。

**Airtime** 是封包實際佔用無線頻道的時間。同樣的資料在不同無線參數下可能有不同 airtime；傳送越久會消耗更多電力，也會增加共享頻道被占用和封包碰撞的機會。因此傳送頻率與資料大小都需要規劃。

**ADR（Adaptive Data Rate）** 讓網路根據接收狀況協助調整裝置的資料速率和發射功率等參數，以兼顧連線、電力與網路容量。固定位置、訊號變化較穩定的裝置通常較適合；移動或訊號快速變化的裝置需要另外評估。參考 [ADR 文件]。

> LoRaWAN 使用的頻道、資料速率、最大 payload 與發射限制依區域參數和當地法規而異；不要將某個地區的 duty cycle 或頻率直接套用到所有地區。
{:.block-warning}

---

### 6. Downlink from Application to Device

> 追蹤 downlink 時，先看誰訂閱 MQTT 指令：Gateway 直連 Broker 時由 Gateway 接收，走 Semtech UDP 時則由遠端 Gateway Bridge 接收，再轉送給 Gateway。
{:.block-tip}

這一章用兩種 LoRaWAN Gateway 連線方式，說明應用程式的 downlink 怎麼送回感測器。第一種是 Gateway 直接連到 MQTT Broker；第二種是 Gateway 透過 Semtech UDP 連到遠端的 ChirpStack Gateway Bridge，再由 Bridge 連到 Broker。兩種方式都能修改感測器的回報週期，差別在於 **誰訂閱 ChirpStack 發出的指令，以及指令怎麼回到 Gateway**。

![ChirpStack、MQTT Broker 與 LoRaWAN Gateway 的連線架構](/image/2026/12-09-ChirpStack_Gateway_Bridge_introduction/1.svg)

看圖時，可以從 **MQTT Broker** 出發，往 Gateway 方向追蹤下表的兩條路徑。圖中另外標示的 **WebSockets** 是 LoRa Basics Station 與 Gateway Bridge 之間的連線；如果你的 Gateway 設定使用 Basics Station，就看這條線。參考 [Connecting a Gateway]。

| Gateway Connection | MQTT Subscriber | Downlink Path |
| :--- | :--- | :--- |
| Gateway 直接連 MQTT Broker | Gateway 內的 MQTT Forwarder | Broker 沿著既有的 MQTT 連線把指令交給 Gateway |
| Gateway 透過 Semtech UDP 連遠端 Bridge | 遠端的 ChirpStack Gateway Bridge | Bridge 把 MQTT 指令轉成 UDP 封包，送回 Gateway |

這兩種部署都可以用啟用 MQTT plugin 的 RabbitMQ 作為 Broker。感測器只在 LoRaWAN 無線端收發資料。參考 [Connecting a Gateway] 與 [RabbitMQ MQTT Plugin]。

#### 6.1 Gateway Connection via MQTT

這裡假設 LoRaWAN Gateway 內部執行與 ChirpStack 相容的 **ChirpStack MQTT Forwarder**。Gateway 透過它連接 MQTT Broker，並將封包轉換成 ChirpStack 預期的 MQTT topic 與訊息格式：

```
Uplink:
End Device → LoRa Radio → LoRaWAN Gateway
           → MQTT Broker → ChirpStack

Downlink:
ChirpStack → MQTT Broker → LoRaWAN Gateway
           → LoRa Radio → End Device
```

先看 Uplink。當 LoRaWAN Gateway 收到感測器的無線封包後，會透過內部程式將 Gateway event 發布到 MQTT Broker，例如：

```text
<REGION>/gateway/<GATEWAY_ID>/event/up
```

ChirpStack 訂閱對應的 Gateway event topic，就能透過 Broker 收到這筆封包。

那 Downlink 要怎麼送回去？其實也使用相同的 MQTT Broker，只是發布和訂閱的方向反過來：

```text
<REGION>/gateway/<GATEWAY_ID>/command/down
```

ChirpStack 選定 Gateway 後，將下行發送指令發布到對應的 command topic。LoRaWAN Gateway 透過內部的 MQTT Forwarder 訂閱自己的 topic，
所以 Broker 會沿著 Gateway 已建立的 MQTT 連線送出指令。Gateway 收到後安排無線發射，End Device 則在接收視窗嘗試接收。

> 所以「誰來聽」的答案是：**LoRaWAN Gateway 內部的 MQTT 程式訂閱 command topic；End Device 則接收 Gateway 發出的無線訊號。** ChirpStack 不需要知道 Gateway 的公開 IP，也不需要對 Gateway 開一個新的外部連線；Broker 使用既有 MQTT 連線轉交訊息。
{:.block-tip}

但 Gateway「支援 MQTT」本身還不夠：不同廠商可能使用不同的 topic、payload 格式或功能，必須確認與 ChirpStack 的 Gateway MQTT backend 相容。MQTT Forwarder 與無線電之間也可能使用本機的 Semtech UDP 或 Concentratord；「Gateway 透過 MQTT 對外連線」不代表其內部沒有 UDP。參考 [ChirpStack MQTT Forwarder] 與 [ChirpStack Gateway MQTT Backend]。

#### 6.2 Gateway Connection via Semtech UDP

如果 Gateway 沒有執行相容的 MQTT Forwarder，也可以讓 Gateway 上的 **Semtech UDP Packet Forwarder** 指向遠端的 ChirpStack Gateway Bridge。Bridge 負責在 Semtech UDP 與 ChirpStack 使用的 MQTT 訊息之間轉換：

```
Uplink:
End Device → LoRa Radio → LoRaWAN Gateway
           → Semtech UDP → Gateway Bridge → MQTT Broker → ChirpStack

Downlink:
ChirpStack → MQTT Broker → Gateway Bridge → Semtech UDP
           → LoRaWAN Gateway → LoRa Radio → End Device
```

**Uplink 時**，LoRaWAN Gateway 使用內部的 Packet Forwarder 將收到的無線封包以 Semtech UDP 送往 Bridge；Bridge 再將 Gateway event publish 到 MQTT Broker，ChirpStack 訂閱後取得資料。

**Downlink 時**，ChirpStack 發布 Gateway 的 `command/down`；訂閱該 topic 的 Gateway Bridge 從 Broker 收到指令，轉換成 Semtech UDP 的 `PULL_RESP`，送回 LoRaWAN Gateway。Gateway 內部的 Packet Forwarder 再依指令安排無線發射。這裡「訂閱 command topic」的是**雲端 Bridge**，不是直接由 Gateway 訂閱。

這裡 Gateway 與 Bridge 之間使用的是 **Semtech UDP Packet Forwarder Protocol**，傳輸層使用 UDP。另一種 Gateway Bridge backend 是 **LoRa Basics Station**，它使用 WebSocket；所以實際上要看 Gateway 的設定，才能確定兩者之間使用哪種協定。參考 [Connecting a Gateway]。

> Gateway Bridge 不一定部署在雲端，也可以安裝在 Gateway 本機。兩種方式的關鍵差別是 **MQTT 轉換元件的位置，以及 Gateway 到該元件之間使用的協定**；實際產品也可能把多個元件整合在一起。
{:.block-warning}

#### 6.3 Downlink Scheduling

上面看到的是 ChirpStack 與 Gateway 之間如何交換資料。但如果我們在應用程式按下「修改回報週期」，指令還需要先進入 ChirpStack，並等待裝置的接收時機。

假設 Class A 感測器在 10:00 上報溫度，應用程式在 10:05 才送出修改指令。這時上一輪接收視窗已結束。如果裝置維持原本的 30 分鐘週期，下次排程機會通常是 10:30 的 uplink 之後。以下用 ChirpStack v4 和遠端 Gateway Bridge 追蹤這筆指令。

```
Application → MQTT Broker → ChirpStack → MQTT Broker → Gateway Bridge
              Application topic         Gateway topic

Gateway Bridge → UDP → LoRaWAN Gateway → LoRa Radio → End Device
```

1. **Application Queue**：應用程式將 payload publish 到裝置的 MQTT downlink topic。ChirpStack 訂閱相關 topic，從 Broker 收到訊息後，將 downlink 加入該裝置的佇列。
2. **Receive Window**：對 Class A 裝置，若目前沒有可用的接收視窗，指令會等待後續 uplink 所帶來的 RX1 / RX2 機會。實際發送仍受佇列、Gateway 和網路排程限制。
3. **Gateway Selection**：裝置 uplink 經 Gateway 送到後端後，ChirpStack 根據可用的接收資訊安排下行，並透過 MQTT 發出對應 Gateway 的 downlink command。
4. **Gateway Bridge**：遠端 Bridge 從 Broker 收到指令，再以 Semtech UDP 送回選定的 LoRaWAN Gateway。
5. **Radio Transmission**：Packet Forwarder 根據指令安排無線發射；End Device 則在 RX1 或 RX2 開啟接收器，嘗試接收 LoRaWAN downlink。

在這個過程中，雖然都有 `command/down`，但應用程式與 Gateway 使用的是兩組不同的 topic：

| Layer | Example Topic | Receiver | Purpose |
| :--- | :--- | :--- | :--- |
| 應用程式 → ChirpStack | `application/<APPLICATION_ID>/device/<DEV_EUI>/command/down` | ChirpStack MQTT Integration | 要求把應用 payload 加入特定裝置的 downlink 佇列 |
| ChirpStack → Gateway 端 | `<REGION>/gateway/<GATEWAY_ID>/command/down` | 負責該 Gateway 的 Bridge / Forwarder | 將已排程的無線發送指令交給 Gateway 端 |

例如，對 ChirpStack 的應用層 topic 發布以下 JSON：

```
{
  "devEui": "0102030405060708",
  "confirmed": false,
  "fPort": 10,
  "data": "AQ=="
}
```

這裡 `devEui` 必須與 topic 中的 `DEV_EUI` 一致；`data` 是 Base64 編碼的應用資料，`AQ==` 代表一個 byte `0x01`。**這個 byte 是什麼指令由裝置的應用協定決定**，不代表所有感測器都會執行相同動作。`fPort` 也要符合裝置的規格。應用程式傳入的是待 ChirpStack 處理的應用 payload；Base64 是編碼而不是加密。參考 [ChirpStack MQTT Integration]。

> 上述 topic 是常見預設形式，實際名稱與區域前綴可能依設定不同。應用程式的 `APPLICATION_ID` 也不是 LoRaWAN 的 `AppEUI` / `JoinEUI`。Gateway 層的訊息可能使用 Protobuf，而不是可直接閱讀的 JSON。
{:.block-warning}

#### 6.4 Semtech UDP and Port 1700

在遠端 Bridge 的部署中，LoRaWAN Gateway 透過 Semtech UDP 把資料送到 Gateway Bridge，目標通常是 Bridge 的 **UDP 1700**。但 Gateway 可能位於 NAT 後面，Bridge 又要怎麼把 Downlink 送回去？

首先，這裡的 `1700` 是 Bridge 常見的接收 port，可以依設定修改；這不代表 Gateway 本身一定使用 UDP 1700 接收資料。參考 [Semtech UDP Backend]。

下行路徑依靠 Packet Forwarder 主動發起的交換：

```
LoRaWAN Gateway                           Gateway Bridge
       |                                        |
       |--- PULL_DATA (UDP 1700) -------------->|
       |<-- PULL_ACK ---------------------------|
       |                                        |
       |<-- PULL_RESP (downlink) ---------------|
       |--- TX_ACK (accepted / rejected) ------>|
```

- **`PULL_DATA`**：Packet Forwarder 定期向 Bridge 發送 keepalive，讓 Bridge 知道回傳位址，也有助於維持 NAT 對應。
- **`PULL_ACK`**：Bridge 確認收到 `PULL_DATA`；它表示這段 UDP 路徑有回應，**不代表裝置已收到 downlink**。
- **`PULL_RESP`**：有下行要排程時，Bridge 對 Packet Forwarder 最近建立的下行 UDP 路徑送出資料；內容包含 `txpk`，描述無線封包和發送參數。它不必等下一次 `PULL_DATA` 才傳，但路徑必須仍然可用。
- **`TX_ACK`**：Packet Forwarder 回報是否接受發送排程，或回報如時間太晚、排程碰撞等錯誤。即使 Gateway 接受排程，也不能據此認定 End Device 已收到或執行指令。

因此，Bridge 確實會透過 UDP 把下行資料送回 Gateway，但目的位址與 port 是從 Packet Forwarder 的下行交換取得，**不一定是 Gateway 的 UDP 1700**。Gateway 在 NAT 後面時，回程能否到達也取決於 NAT 對應是否仍有效，以及防火牆是否允許；`PULL_DATA` 不是 TCP 連線，也不能保證任何網路環境都能穿透。參考 [Semtech UDP Protocol]。

如果 Bridge 或 MQTT Forwarder 裝在 Gateway 本機，Packet Forwarder 可以把 UDP 指向 `127.0.0.1:1700`；此時 UDP 只在 Gateway 內部使用，Bridge 或 Forwarder 再透過 MQTT 與遠端 Broker 溝通。若使用 Basics Station 或其他 Gateway 後端，實際路徑會不同，不能直接套用上述 UDP 流程。參考 [Connecting a Gateway]。

#### 6.5 Downlink Troubleshooting

1. **Application Layer**：確認 MQTT topic、Application ID、DevEUI、JSON 欄位與裝置 payload 格式正確，並檢查 ChirpStack 的裝置佇列與日誌。
2. **Receive Windows**：確認裝置已入網、持續 uplink，且 Class A 的下行已排入可用的 RX1 / RX2。佇列中有資料不代表 Gateway 已經發送。
3. **Gateway MQTT**：檢查區域前綴、Gateway ID、Broker 連線與 ACL，確認有對應的 `command/down`，Bridge 或 Forwarder 也有訂閱該 topic。
4. **Semtech UDP**：檢查 Packet Forwarder 的 `PULL_ACK`、Bridge 與 Gateway 的日誌，以及是否收到 `PULL_RESP` / `TX_ACK`；若回報 `TOO_LATE` 或 `COLLISION_PACKET`，再查發送時機或排程衝突。
5. **Radio and Device**：確認 Gateway 的發射結果、頻率與資料速率，以及裝置是否在正確視窗接收。需要確認應用指令是否真的生效時，讓裝置另行回報應用層結果。

---

### 7. Conclusion

> **選擇 LoRaWAN 的條件**：裝置分散、供電受限，只需定期傳送少量資料，而且應用能接受下行等待時間。
{:.block-tip}

農田感測器能定期回報溫度，表示從裝置到後端的 uplink 路徑已經走通。如果還要遠端修改設定，就得多問一件事：現場能等多久？對每 30 分鐘上報一次的 Class A 裝置，錯過這次接收視窗，就可能要再等近半小時。

要確認設定是否真的從 30 分鐘改成 10 分鐘，可以讓裝置在套用後回報目前的週期。ChirpStack 的佇列能告訴我們指令是否還在等，Gateway 的日誌可以用來查排程結果，最後由裝置回報實際採用的值。

### References

1. [LoRaWAN™ 1.0.3 Specification][LoRaWAN 1.0.3 Specification] — LoRa Alliance
2. [LoRaWAN for Developers][LoRa Alliance 開發者文件] — LoRa Alliance
3. [Smart Manufacturing Unpacked: Connectivity choices for industrial IoT][GSMA IoT 連線選擇] — GSMA
4. [Architecture][The Things Stack 架構] — The Things Stack
5. [End Device Activation][裝置啟用] — The Things Network
6. [Security][LoRaWAN 安全機制] — The Things Network
7. [Message Types][LoRaWAN 訊息格式] — The Things Network
8. [Device Classes] — The Things Network
9. [Adaptive Data Rate][ADR 文件] — The Things Network
10. [Frequency Plans] — The Things Network
11. [LoRa® and LoRaWAN®][Semtech LoRa 與 LoRaWAN] — Semtech
12. [Spreading Factors] — The Things Network
13. [Modulation & Data Rate] — The Things Network
14. [MQTT][ChirpStack MQTT Integration] — ChirpStack Integration
15. [Semtech UDP packet-forwarder][Semtech UDP Backend] — ChirpStack Gateway Bridge
16. [Basic communication protocol between Lora gateway and server][Semtech UDP Protocol] — Semtech
17. [Connecting a Gateway] — ChirpStack
18. [Introduction][ChirpStack MQTT Forwarder] — ChirpStack MQTT Forwarder
19. [MQTT][ChirpStack Gateway MQTT Backend] — ChirpStack Gateway Backend
20. [MQTT Plugin][RabbitMQ MQTT Plugin] — RabbitMQ

[LoRaWAN 1.0.3 Specification]: https://lora-alliance.org/wp-content/uploads/2020/11/lorawan1.0.3.pdf
[LoRa Alliance 開發者文件]: https://lora-alliance.org/lorawan-for-developers/
[GSMA IoT 連線選擇]: https://www.gsma.com/solutions-and-impact/industries/connected-manufacturing/gsma_resources/connectivity-choices-for-industrial-iot/
[The Things Stack 架構]: https://www.thethingsindustries.com/docs/concepts/architecture/
[裝置啟用]: https://www.thethingsnetwork.org/docs/lorawan/end-device-activation/
[LoRaWAN 安全機制]: https://www.thethingsnetwork.org/docs/lorawan/security/index.html
[LoRaWAN 訊息格式]: https://www.thethingsnetwork.org/docs/lorawan/message-types/
[Device Classes]: https://www.thethingsnetwork.org/docs/lorawan/classes/index.html
[ADR 文件]: https://www.thethingsnetwork.org/docs/lorawan/adaptive-data-rate/index.html
[Frequency Plans]: https://www.thethingsnetwork.org/docs/lorawan/frequency-plans/
[Semtech LoRa 與 LoRaWAN]: https://www.semtech.com/uploads/technology/LoRa/lora-and-lorawan.pdf
[Spreading Factors]: https://www.thethingsnetwork.org/docs/lorawan/spreading-factors/
[Modulation & Data Rate]: https://www.thethingsnetwork.org/docs/lorawan/modulation-data-rate/
[ChirpStack MQTT Integration]: https://www.chirpstack.io/docs/chirpstack/integrations/mqtt.html
[Semtech UDP Backend]: https://www.chirpstack.io/docs/gateway-bridge/backends/semtech-udp.html
[Semtech UDP Protocol]: https://github.com/Lora-net/packet_forwarder/blob/master/PROTOCOL.TXT
[Connecting a Gateway]: https://www.chirpstack.io/docs/guides/connect-gateway.html
[ChirpStack MQTT Forwarder]: https://www.chirpstack.io/docs/chirpstack-mqtt-forwarder/index.html
[ChirpStack Gateway MQTT Backend]: https://www.chirpstack.io/docs/chirpstack/backends/mqtt.html
[RabbitMQ MQTT Plugin]: https://www.rabbitmq.com/docs/mqtt

> ##### Last Edit
> 12-16-2026 23:58
{: .block-warning }
