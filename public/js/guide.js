// 實務指南的語言。文字與連結由共用的 localizePage 處理。
import { guideLinks, localizePage } from "./home.js";

await localizePage(guideLinks);

// 譯文長度不同會改變段落位置；帶 # 進來的（例如結果頁的分群方法說明）重新對準該段。
if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
