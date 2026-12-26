# 為整個服務提供證明

[English](whole-service.md)

口袋審議會計票、畫意見地圖，也讓 AI 模型寫報告。不論服務由誰經營、程式由誰寫，參與的人都應該能信賴結果。

目前已經證明的，是這項服務怎麼做決定。這一頁說明其餘部分還要做什麼，以及任何人怎麼判斷工作完成了。

## 分工

規則由人來定。每條規則都從一句參與者讀得懂的話開始，例如「早投票或晚投票，份量都一樣」。智慧體負責寫程式和證明，再由兩個各自獨立的證明檢查器 [Bend](https://github.com/bendlang/bend) 與 [Rattle](https://github.com/anthropics/rattle) 檢驗。

想知道這項服務答應了什麼，讀規則就可以。證明是給檢查器讀的。

## 目前進度

下表是 12 月 24 日的紀錄。後來加入的[重計核心](../core/recount/LAWS.bend)有 49 條 Bend 定律和 3 項故障測試，涵蓋改票、傳送小計、完成同步，以及同步後才抵達的舊訊息。[升級指南](recount-release.md)列出模型以外的前提。CI 會把譯本讀回來核對，不會執行 Rattle 本體。

| | 2026 年 12 月 24 日 |
|---|---|
| 做決定的部分，共 [14 個小程式](../core/README.md) | 536 條規則，對每一種輸入都成立，兩個檢查器都已證明 |
| 其餘部分 | 約 18,000 行 TypeScript，有測試，還沒有證明 |
| 故意在小程式裡弄壞的地方 | 28 處，全都被對應的規則抓到 |
| 最大的公開 Polis 資料集，225,040 票 | 計算時間是沒有證明時的兩到三倍 |

## 還在證明之外的部分

| 層次 | 現況 | 第一條要證明的規則 |
|---|---|---|
| **儲存** | SQLite：每場討論一個物件，另有 16 個投票分片（[`vote-shard.ts`](../src/vote-shard.ts)、[`conversation.ts`](../src/conversation.ts)） | 公布的票數永遠等於把存下來的票重數一次，當機或重試以後也一樣。 |
| **訊息** | 分片定時送出小計，佇列可能重複送達 | 訊息遲到、重複或順序顛倒，都不會改變票數。 |
| **入口** | 解析 HTTP 與簽章票證（[`index.ts`](../src/index.ts)） | 沒有這場討論、這個人的有效票證，就不會寫入任何一票。 |
| **統計** | Bend 使用 32 位元浮點數；橋接分數仍用 TypeScript，因為 Bend 版算一百萬票要一秒 | 捨入誤差不會讓任何人換到別的群。 |
| **AI 報告** | 提示、模型呼叫與解析（[`sensemaking.ts`](../src/sensemaking.ts)） | 不論模型回傳什麼，頁面只顯示 [`evidence`](../core/evidence/LAWS.bend) 與 [`privacy`](../core/privacy/LAWS.bend) 的規則允許的內容。 |
| **執行中的程式** | Bend 產生 JavaScript，再與它取代的程式比對 | 實際執行的程式，做的就是已證明的程式所說的事。 |
| **網頁** | 瀏覽器裡的 JavaScript（[`public/js`](../public/js)） | 寫著「同意」的按鈕，送出的就是同意。 |

類似的層次，過去都有團隊分別證明過：當機後仍正確的檔案系統（[FSCQ](https://pdos.csail.mit.edu/papers/fscq:sosp15.pdf)）、分散式系統（[IronFleet](https://www.microsoft.com/en-us/research/wp-content/uploads/2015/10/ironfleet.pdf)）、密碼學（[HACL*](https://hacl-star.github.io/)），以及浮點數的編譯（[CompCert](https://xavierleroy.org/publi/fp-compcert-arith13.pdf)）。每個團隊用的工具都不同。

難的是把它們全部放進同一個架構，在服務不斷修改時依然正確，而且夠快。這種規模的工作，過去不是公民專案負擔得起的：[seL4 核心](https://trustworthy.systems/projects/OLD/l4.verified/numbers)有 8,700 行 C 程式，花了大約 25 人年。

## 工作順序

1. **儲存。** 存下來的票才是依據，小計只是副本。模型已涵蓋任意有限長度的歷程，還要證明 SQLite 的實際寫入與平台的訊息傳遞符合模型。
2. 分片與討論之間的**訊息**。兩端都需要儲存層的規則。
3. **入口**，確保存下來的票就是人們投的票。
4. **統計**，證明捨入誤差的上限，並維持全速。
5. **報告**，模型寫的任何內容都繞不過規則。
6. **執行中的程式**，自行架設的人可以一路驗證到 x86-64 機器碼。

每完成一步，服務都要能照常運作、通過測試，在公開資料上得到同樣的結果。

## 怎樣算完成

- **兩個檢查器接受每一條規則**，不使用公理。`npm run core:check` 與 [core/README.md](../core/README.md) 的往返檢查涵蓋整個服務。
- **故意弄壞的每個地方，都有一條叫得出名字的規則抓到。** `npm run core:faults` 在每一層都有這樣的例子，其中一部分由沒有寫過這些程式的人提供。
- **證明過的服務和沒有證明的一樣快。** 以 Bowling Green 資料集的 225,040 票測量，對照以一般 TypeScript 做同樣工作的時間：證明以前的最後一個版本 `cdce690`，加上後來增加的運氣比對。
- **結果不變。** `npm run validate:opendata` 以四場公開的對話，與官方分群比對。

## 人們還需要信任什麼

- 規則本身定得對。所以規則必須讓人讀得懂。
- 兩個證明檢查器。
- 機器與作業系統。放在 Cloudflare 上時，還包括 Cloudflare 自己的軟體。

沒有一條規則保證模型真的理解人。規則限制的，是模型寫出來的東西能派上什麼用場。

## 提議一條規則

請[開一個 issue](https://github.com/audreyt/pocket-polis/issues)，寫下一句永遠應該成立的話，再舉一個違反它的例子。歡迎附上證明，沒有也可以。
