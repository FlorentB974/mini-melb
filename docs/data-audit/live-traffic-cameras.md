# Melbourne traffic cameras

Checked 29 November 2026 AEDT. The map includes two public live broadcasts and ten road-camera feeds that publish recent snapshots. The camera switch defaults to on. The popover loads the selected player and removes it when closed. [Map inventory](../../dist/camera-data.mjs) · [Map controls](../../README.md#traffic-cameras)

## Live video

| Camera | Publisher and location |
| --- | --- |
| West Gate Bridge | Spotswood Trailers films bridge traffic from Spotswood. The marker is on the Port Melbourne section of the bridge and represents the road being viewed. The bundled broadcast is `0-xvuP6Caio`. [Camera operator](https://spotswoodtrailers.com.au/WestGateBridgeTrafficCameraSpotswoodTrailers.html) · [Live channel](https://www.youtube.com/@spotswoodtrailers/live) · [Port Melbourne map](https://mvga-prod-files.s3.ap-southeast-4.amazonaws.com/public/2024-05/suburb-map-port-melbourne.pdf) |
| City Road at Southbank Boulevard | Cityscape Live publishes street traffic. Its current preview with a same-day timestamp matches the location reference. The marker uses the shared carriageway geometry at the intersection. The bundled broadcast is `gEbrHdFRgpQ`. [Live video](https://www.youtube.com/watch?v=gEbrHdFRgpQ) · [Live channel](https://www.youtube.com/@CityscapeLive/live) · [Location reference](https://worldcam.eu/webcams/australia-oceania/victoria/40204-melbourne-southbank) · [OpenStreetMap junction](https://www.openstreetmap.org/node/107172451) |

Both embedded players showed **Live** and **Pause video** in Safari on the local app. The popover keeps a link to the publisher’s YouTube live channel because individual broadcast IDs can change when a stream restarts. Replace the ID in the inventory when that happens. A future automatic lookup could use the YouTube API’s channel, current live event and embeddable video filters. [YouTube embedding and referrer requirements](https://support.google.com/youtube/answer/171780?hl=en-GB) · [YouTube search API](https://developers.google.com/youtube/data/reference/rest/v3/search/list)

## Traffic snapshots

Each Windy player returned a recent timestamp on 29 November. Its current frame responded as a JPEG with a same-day `Last-Modified` header. The popover uses Windy’s attributed player with its source timestamp and 24-hour timelapse. The widget is used in the local, non-commercial map. Windy has separate conditions for commercial use and its API. [Windy webcam embed](https://embed.windy.com/config/webcam) · [Windy terms, section 8.6](https://account.windy.com/agreements/windy-terms-of-use) · [Windy webcam API](https://api.windy.com/webcams/docs)

| Location | Windy source |
| --- | --- |
| CityLink at Flemington Road, Travancore | [1229967401](https://www.windy.com/webcams/1229967401) |
| CityLink at Victoria Street, Brunswick West | [1653856165](https://www.windy.com/webcams/1653856165) |
| Bolte Bridge entry, Port Melbourne | [1668040412](https://www.windy.com/webcams/1668040412) |
| CityLink at Power Street, Southbank | [1229967436](https://www.windy.com/webcams/1229967436) |
| Burnley Tunnel, Southbank | [1654606347](https://www.windy.com/webcams/1654606347) |
| Domain Tunnel at Southbank | [1793906880](https://www.windy.com/webcams/1793906880) |
| Domain Tunnel entry, Cremorne | [1654606727](https://www.windy.com/webcams/1654606727) |
| CityLink at Napier Street, Strathmore | [1229967426](https://www.windy.com/webcams/1229967426) |
| CityLink at Gibdon Street, Burnley | [1229967418](https://www.windy.com/webcams/1229967418) |
| CityLink at Yarra Boulevard, Burnley | [1668046379](https://www.windy.com/webcams/1668046379) |

The camera markers identify approximate road locations or viewpoints. Locations were cross-checked against public listings and named roads. Straya lists 60 camera records. The full audit documents each one and the results of its image check. Napier Street replaced a second pin that showed the Domain Tunnel Entry view. Windy showed the Napier Street frame at 2:46 pm AEDT. [60-camera audit](melbourne-camera-directory.md) · [Windy Napier Street](https://www.windy.com/webcams/1229967426)

## Other camera networks

- **Linkt / Transurban.** The Melbourne traffic map config lists 16 markers. Thirteen returned recent frames. The Bolte Bridge, Footscray Road and Bolte Exit to Tunnel cameras displayed unavailable frames. Heyington Bridge westbound, CityLink Soundtube and Bulla Road were current when checked. Their public viewing path is Linkt’s map. Linkt’s terms restrict third-party framing and reproduction of its material without written consent, subject to stated exceptions. [Linkt Melbourne traffic](https://www.linkt.com.au/using-toll-roads/traffic-and-roadworks/melbourne#live) · [Linkt terms, section 4](https://www.linkt.com.au/legal/policies/terms-of-use)
- **VicTraffic and Transport Victoria.** The state directory mentions cameras. The current VicTraffic service and Transport Victoria road data catalogue did not surface a public camera API. The Traffic Operations Centre has access to more than 1,600 cameras across its own network and with toll-road partners. [Victorian transport directory](https://www.vic.gov.au/transport) · [VicTraffic](https://traffic.transport.vic.gov.au/) · [Transport Victoria CCTV](https://transport.vic.gov.au/road-and-active-transport/business-and-industry/road-and-traffic-management/traffic-cameras-and-cctv)
- **EastLink and City of Melbourne.** EastLink describes its cameras as control-room tools. City of Melbourne’s Safe City Camera Program limits real-time access to designated personnel and provides recordings under specific conditions. [EastLink safety](https://www.eastlink.com.au/about-eastlink/eastlink-safety) · [Safe City Camera Program policy, pp. 4–5](https://mvga-prod-files.s3.ap-southeast-4.amazonaws.com/public/2025-12/safe-city-camera-program-policy.pdf)

## Live road data

Transport Victoria’s **Freeway Travel Time** data is CC BY 4.0 and provides speed, congestion and travel time from sensors. Its traffic resource updates every 30 seconds and its GIS companion updates every 12 hours. **Unplanned Disruptions – Road v3** refreshes every 60 seconds and **Planned Disruptions – Road** every 30 minutes. These APIs require a Transport Victoria Open Data Portal key. An unauthenticated freeway request returned HTTP 401. The returned coverage and observation fields need a keyed check before a traffic overlay can use them. [Freeway Travel Time](https://opendata.transport.vic.gov.au/dataset/freeway-travel-time) · [Unplanned disruptions](https://opendata.transport.vic.gov.au/dataset/unplanned-disruptions-road) · [Planned disruptions](https://discover.data.vic.gov.au/dataset/planned-disruptions-road) · [API key instructions](https://opendata.transport.vic.gov.au/news-and-updates/consolidating-access-to-transport-apis)

Transport Victoria’s **Bluetooth Travel Time** catalogue describes near-real-time speeds, congestion and geometry under CC BY-NC 4.0. The mirrored DataVic catalogue says CC BY 4.0. The publisher’s terms are the more restrictive listing. The standalone Waze Live Map offers public real-time conditions. Its embed guidelines prohibit association with another map, so it is suitable as a standalone source. [Transport Victoria listing](https://opendata.transport.vic.gov.au/dataset/bluetooth-travel-time) · [DataVic listing](https://discover.data.vic.gov.au/dataset/bluetooth-travel-time) · [Waze embed guidelines](https://developers.google.com/waze/iframe/#guidelines)
