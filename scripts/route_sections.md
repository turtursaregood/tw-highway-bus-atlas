# 北竹走廊的客運專用路段

一般汽車導航容易略過公車專用道、轉運站及中途繞駛。生成器會先取得 OSRM 路線，再用 `route_sections.json` 中的折線替換指定區間。座標順序為經度、緯度，`sb` 代表去程，`nb` 代表返程。`from` 或 `to` 為空時，以路線起點或終點為界。若原線找不到距離 50 公尺內的銜接點，生成器會在寫檔前停止。

## 2026 年 12 月核對範圍

- [1728 站序](https://taiwanhelper.com/bus/THB/THB1728)與雙向路線截圖顯示，仁愛圓環至公館雙向經仁愛路、新生南路及羅斯福路。往新竹停和平新生路口，往台北停龍安國小、幸安國小、仁愛建國路口一及二、仁愛大安路口。
- [1820 站序](https://taiwanhelper.com/bus/THB/THB1820)和往竹東截圖用於核對台北出站、板橋進出站及龍潭繞駛。[板橋客運站](https://taiwanhelper.com/bus/stop/THB132373)去返程站位不同。1820A、1821 的台北和板橋共線段沿用同一組控制點。
- [1821 站序](https://taiwanhelper.com/bus/THB/THB1821)顯示往竹東先停[龍潭中正路](https://taiwanhelper.com/bus/stop/THB144922)，再停[龍潭轉運站](https://taiwanhelper.com/bus/stop/THB145611)，與 1820 順序相反。中正路以共用站點表示，1821 去程在對向上車。未提供截圖的龍潭路段依站序與道路推繪。
- 道路參考 [OpenFreeMap](https://openfreemap.org/) 的 [OpenMapTiles](https://openmaptiles.org/) 向量圖資，資料來自 [OpenStreetMap 貢獻者](https://www.openstreetmap.org/copyright)。折線為路網示意，站內動線及匝道未經實車 GPS 驗證。補入的站牌未另行推算班次。

## 板橋歷史站位

1653、3777 的歷史站點與現行國光客運分列。站點代表站區概略位置，無法從公告確認個別月台的精確座標。時間軸每年只能選一個站位，2013 採遷站前、2020 採遷站後。未選年份時使用兩線曾共用的縣民大道臨時站。專案中 1653 的 2004 年站址未確認，沿用概略位置。

- [2013 年遷站報導](https://www.e-hsc.com.tw/hsc/newest/583)記載 12 月 16 日因捷運共構施工，舊站遷至新站路對面的臨時站。
- [新北市交通局 2020 年公告](https://www.traffic.ntpc.gov.tw/home.jsp?act=be4f48068b2b0031&dataserno=3f57093c29b7dcaed7e0bebdb7310d04&id=148)確認 5 月 12 日從縣民大道與新站路口，遷至環狀線板橋站北側的新站路與站前路口。
- [新北市政府啟用公告](https://www.ntpc.gov.tw/ch/home.jsp?dataserno=afe57649e9fcce9ad2894ce49047fe43&id=e8ca970cde5c00e1)記載現行新北板橋轉運站於 2021 年 4 月 8 日正式啟用。
