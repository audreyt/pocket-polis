# Validation on open data ｜ 開放資料驗證

The Computational Democracy Project publishes real Polis conversations with the groups that its own service found. This page compares them with the groups that Pocket Polis finds.

```bash
npm ci
npm run validate:opendata
```

The command downloads four datasets at a fixed commit, checks their hashes and runs `computeMath`, which computes the opinion map and the groups of every report. It fails if a result differs from the table. CI runs it on every push.

| Dataset | People (grouped) | Votes | Statements | Groups here / official | Adjusted Rand index | Purity |
|---|---:|---:|---:|---:|---:|---:|
| `vtaiwan.uberx` | 1,912 (1,218) | 49,348 | 119 | 2 / 2 | 0.754 | 0.936 |
| `brexit-consensus` | 204 (189) | 5,303 | 50 | 2 / 2 | 0.876 | 0.968 |
| `american-assembly.bowling-green` | 2,010 (1,576) | 225,040 | 607 | 2 / 2 | 0.756 | 0.935 |
| `football-concussions` | 1,468 (582) | 13,784 | 161 | 4 / 2 | 0.160 | 0.845 |

- **Adjusted Rand index**: 1 means the same groups, about 0 means chance.
- **Purity**: the share of people whose group here falls into one official group. High purity with a low index means that official groups were split further, not mixed.

## How to read it

- In three of the four conversations the number of groups is the official one, and 94 to 97 percent of people stand with the same others.
- **`vtaiwan.uberx`** is the conversation on Uber in Taiwan in 2015. The first point of agreement here is the sentence about safety that became known at the time.
- **`football-concussions`** is a known deviation. People answered 24 of 161 statements on average. The official service keeps the number of groups from one run to the next, and this is a single run without a past. Most of our four groups are parts of the two official ones.

## What changed in December 2026

From November 30 to December 23 the code no longer gave these results, and this page still claimed them. Two causes were found and fixed on December 24:

- The score that picks the number of groups had been weighted by people. Each base cluster now counts once again, as described in [algorithm.md](algorithm.md).
- A split had to explain a tenth of all differences between voters. In a long poll no split into two can do that, and in a small one luck alone can. Now the real votes have to divide people more than 99 random deals of the same votes do ([algorithm.md](algorithm.md), section 3b).

The check runs in CI since then, so that the page and the code cannot part again.

## 中文摘要

`npm run validate:opendata` 會下載四份固定版本的公開資料、核對雜湊，再以計算每份報告的 `computeMath` 重算；結果與上表不同就失敗，每次推送都會在 CI 執行。

- 四場討論中有三場的群數與官方相同，94% 到 97% 的人和同一批人站在一起。
- `vtaiwan.uberx` 是 2015 年 vTaiwan 的 Uber 案，共識第一名正是當年著名的「安全第一」那一句。
- `football-concussions` 是已知偏差：每人平均只投了 161 句中的 24 句，我們的四群大多是官方兩群的再細分。
- 2026 年 11 月 30 日到 12 月 23 日之間，程式其實已經得不到這些結果，文件卻沒有更新。12 月 24 日修正了兩個原因：選群數的輪廓係數改回每個基礎群只算一次；原本要求分群解釋一成的差異，長問卷很難達到，小型討論卻靠運氣就能達到，現在改為真實的票必須比隨機重發 99 次的票都更分歧（見 [algorithm.md](algorithm.md) 第 3b 節）。

## Licence of the data ｜ 資料授權

Data was gathered using the Polis software (compdemocracy.org/polis) and is sub-licensed under CC BY 4.0 with Attribution to The Computational Democracy Project. The data and more information about how the data was collected can be found at: https://github.com/compdemocracy/openData
