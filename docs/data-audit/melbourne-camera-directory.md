# Melbourne traffic camera directory

Checked 29 November 2026 AEDT. Straya's Melbourne directory contains **60 public road traffic camera listings** across metropolitan Melbourne. Each entry has a location and a still-image link. Straya credits VicRoads for 46 entries and CityLink for 14. Twelve of the published pins fall inside the City of Melbourne boundary. The pin count includes repeated locations and depends on Straya's coordinates. [Melbourne directory](https://straya.io/victoria/melbourne/) · [VicRoads listings](https://straya.io/providers/vicroads/) · [CityLink listings](https://straya.io/providers/citylink/) · [Municipal boundary](https://data.melbourne.vic.gov.au/explore/dataset/municipal-boundary/)

## Camera images checked

- **Nine distinct Transurban links showed current traffic.** The 13 Straya entries pointing to Transurban use 11 distinct image URLs. At 2:54 pm and 2:55 pm AEDT, nine showed a timestamped traffic image and changed between requests. Footscray Road and Bolte Exit to Tunnel returned unchanged images reading “CAMERA UNAVAILABLE”. The Bolte Bridge listing showed Flemington Road. Both Bolte Entry listings use the same image. The Heyington Rail Bridge listing gave the opposite direction to the operator's westbound frame. The table links each of the operator images. [Linkt's Melbourne traffic map](https://www.linkt.com.au/using-toll-roads/traffic-and-roadworks/melbourne#live)
- **Two more views worked through Windy.** Straya's Domain Tunnel and Power Street image links failed, while their Windy players returned camera-stamped images from 2:45 pm and 2:47 pm AEDT respectively. These two views are already in the project. [Domain Tunnel](https://www.windy.com/webcams/1793906880) · [Power Street](https://www.windy.com/webcams/1229967436) · [Project camera sources](live-traffic-cameras.md)
- **The legacy links provided no images.** The 46 URLs on Straya's previous VicTraffic image host have filenames with Unix timestamps from 20 May 2023. Requests for those URLs timed out or failed DNS resolution during the check. The CloudFront link for the second Flemington Road entry also failed DNS resolution. This establishes the result for the directory's public links on the check date. The current state VicTraffic service describes road disruption information, and Transport Victoria separately reports more than 1,600 cameras available to its Traffic Operations Centre and partners. [Example legacy image listing](https://straya.io/webcams/flinders-street-elizabeth-street-east/) · [VicTraffic service](https://transport.vic.gov.au/road-and-active-transport/victraffic) · [Transport Victoria CCTV](https://transport.vic.gov.au/road-and-active-transport/business-and-industry/road-and-traffic-management/traffic-cameras-and-cctv)

The Transurban placeholder frames carried observation times of 14 September (Bolte Exit) and 7 October (Footscray Road) despite returning HTTP 200. The municipality test uses the directory's map pins and the project's bundled City boundary. The coordinates identify approximate viewpoints. [Boundary used for the check](../../dist/municipal-boundary.geojson)

## Overlap with the map

The two Cremorne listings showed the same Domain Tunnel Entry viewpoint. Napier Street at Strathmore has a working Windy player and replaces the duplicate in the atlas. Heyington Bridge westbound near Toorak also showed a current frame and is available to view in Linkt’s traffic map. Both published pins fall outside the City of Melbourne. [Domain Tunnel Entry on Windy](https://www.windy.com/webcams/1654606727) · [Napier Street on Windy](https://www.windy.com/webcams/1229967426) · [Linkt Melbourne traffic](https://www.linkt.com.au/using-toll-roads/traffic-and-roadworks/melbourne#live)

## All 60 listings

The first 12 rows fall inside the City of Melbourne boundary. Each row is a traffic snapshot listing. Direction is the directory's label, and the final column records the observed result or alternate source.

| Location | Listed suburb and direction | Latitude, longitude | City of Melbourne | Directory credit | Image check |
| --- | --- | --- | --- | --- | --- |
| [Bolte Bridge](https://straya.io/webcams/bolte-bridge-south/) | Docklands · south | -37.815572, 144.933707 | Yes | CityLink | [Shows Flemington Road](https://cmlwebcam.transurban.com/wimages/webcam01.jpg) |
| [Bolte Bridge – West Gate Freeway](https://straya.io/webcams/bolte-bridge-west-gate-freeway-north/) | Port Melbourne · north | -37.826063, 144.930812 | Yes | VicRoads | Legacy URL |
| [Bolte Exit to Tunnel](https://straya.io/webcams/bolte-exit-to-tunnel-east-2/) | Port Melbourne · east | -37.826079, 144.931375 | Yes | VicRoads | Legacy URL |
| [Bolte Exit to Tunnel](https://straya.io/webcams/bolte-exit-to-tunnel-east/) | Port Melbourne · east | -37.826079, 144.931375 | Yes | CityLink | [Unavailable placeholder](https://cmlwebcam.transurban.com/wimages/webcam12.jpg) |
| [Burnley Tunnel](https://straya.io/webcams/burnley-tunnel-east/) | Burnley · east | -37.824600, 144.985027 | Yes | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam03.jpg) |
| [Domain Tunnel](https://straya.io/webcams/domain-tunnel-west/) | Southbank · west | -37.825087, 144.975033 | Yes | CityLink | [Current on Windy](https://www.windy.com/webcams/1793906880) |
| [Domain Tunnel Entry](https://straya.io/webcams/domain-tunnel-entry-west/) | Cremorne · west | -37.827066, 144.986246 | Yes | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam13.jpg) |
| [Flinders Street (at Elizabeth Street)](https://straya.io/webcams/flinders-street-elizabeth-street-east/) | Melbourne · east | -37.818138, 144.965409 | Yes | VicRoads | Legacy URL |
| [Footscray Road](https://straya.io/webcams/footscray-road-south/) | West Melbourne · south | -37.809388, 144.933640 | Yes | CityLink | [Unavailable placeholder](https://cmlwebcam.transurban.com/wimages/webcam11.jpg) |
| [Power Street](https://straya.io/webcams/power-street-east/) | Southbank · east | -37.826509, 144.965568 | Yes | CityLink | [Current on Windy](https://www.windy.com/webcams/1229967436) |
| [Racecourse Road (at Boundary Road)](https://straya.io/webcams/racecourse-road-boundary-road-west/) | North Melbourne · west | -37.789316, 144.940094 | Yes | VicRoads | Legacy URL |
| [West Gate Freeway (at Montague Street)](https://straya.io/webcams/west-gate-freeway-montague-street-east/) | Southbank · east | -37.826977, 144.949117 | Yes | VicRoads | Legacy URL |
| [Beaconsfield Parade (at Kerferd Road)](https://straya.io/webcams/beaconsfield-parade-kerferd-road-south-east/) | Albert Park · southeast | -37.849154, 144.951769 | — | VicRoads | Legacy URL |
| [Bell Street (at Albert Street)](https://straya.io/webcams/bell-street-albert-street-west/) | Preston · west | -37.747246, 145.021587 | — | VicRoads | Legacy URL |
| [Bolte Entry](https://straya.io/webcams/bolte-entry-west/) | Port Melbourne · west | -37.829142, 144.928503 | — | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam09.jpg) |
| [Bolte Entry (Magic Mountain)](https://straya.io/webcams/bolte-entry-magic-mountain-west/) | Port Melbourne · west | -37.829142, 144.928503 | — | VicRoads | [Current, same image as Bolte Entry](https://cmlwebcam.transurban.com/wimages/webcam09.jpg) |
| [Calder Freeway (at Keilor Park Drive)](https://straya.io/webcams/calder-freeway-keilor-park-drive-west/) | Keilor Park · outbound | -37.726391, 144.849172 | — | VicRoads | Legacy URL |
| [Eastern Freeway (at Bulleen Road)](https://straya.io/webcams/eastern-freeway-bulleen-road-east/) | Balwyn North · outbound | -37.779987, 145.078293 | — | VicRoads | Legacy URL |
| [Eastern Freeway (at Yarra Bend Road)](https://straya.io/webcams/eastern-freeway-yarra-bend-road-east/) | Fairfield · outbound | -37.794079, 145.005748 | — | VicRoads | Legacy URL |
| [Flemington Road](https://straya.io/webcams/flemington-road-south-2/) | North Melbourne · south | -37.786574, 144.939505 | — | VicRoads | Legacy URL, same pin as CityLink Flemington Road |
| [Flemington Road](https://straya.io/webcams/flemington-road-south/) | North Melbourne · south | -37.786574, 144.939505 | — | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam01.jpg) |
| [Gibdon Street](https://straya.io/webcams/gibdon-street-west/) | Burnley · west | -37.830812, 145.010422 | — | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam04.jpg) |
| [Heyington Bridge](https://straya.io/webcams/heyington-bridge/) | Burnley · east | -37.833118, 145.023742 | — | VicRoads | Legacy URL |
| [Heyington Rail Bridge](https://straya.io/webcams/heyington-rail-bridge-east/) | Toorak · east | -37.833118, 145.023742 | — | CityLink | [Current, operator says westbound](https://cmlwebcam.transurban.com/wimages/webcam08.jpg) |
| [Hoddle Street (at Johnson Street)](https://straya.io/webcams/hoddle-street-johnson-street-south/) | Abbotsford · south | -37.799977, 144.992982 | — | VicRoads | Legacy URL |
| [Kangaroo Ground-Warrandyte Road](https://straya.io/webcams/kangaroo-ground-warrandyte-road-south/) | North Warrandyte · south | -37.730081, 145.228696 | — | VicRoads | Legacy URL |
| [Kingsway (at Sturt Street)](https://straya.io/webcams/kingsway-sturt-street-south/) | Southbank · outbound | -37.830779, 144.965065 | — | VicRoads | Legacy URL |
| [M1, Monash Freeway at South Gippsland Highway](https://straya.io/webcams/m1-monash-freeway-south-gipps-highway/) | Endeavour Hills · inbound | -37.991567, 145.255278 | — | VicRoads | Legacy URL |
| [M1, Monash Freeway (at Stephensons Road)](https://straya.io/webcams/m1-monash-freeway-stephensons-road-east/) | Waverley · outbound | -37.891861, 145.120403 | — | VicRoads | Legacy URL |
| [M1, Monash Freeway (at Toorak Road)](https://straya.io/webcams/m1-monash-freeway-toorak-road/) | Kooyong · outbound | -37.839246, 145.038871 | — | VicRoads | Legacy URL |
| [M1, Monash Freeway (at Wellington Road)](https://straya.io/webcams/m1-monash-freeway-wellington-road/) | Wheelers Hill · inbound | -37.920298, 145.173825 | — | VicRoads | Legacy URL |
| [Metro Ring Road (at Edgars Road)](https://straya.io/webcams/metro-ring-road-edgars-road-west/) | Thomastown · west | -37.687519, 145.002167 | — | VicRoads | Legacy URL |
| [Mount Alexander Road (at Puckle Street)](https://straya.io/webcams/mount-alexander-road-puckle-street-south/) | Moonee Ponds · south | -37.766810, 144.924767 | — | VicRoads | Legacy URL |
| [Napier Street](https://straya.io/webcams/napier-street-east/) | Strathmore · east | -37.733053, 144.918541 | — | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam05.jpg) |
| [Nepean Highway (at North Road)](https://straya.io/webcams/nepean-highway-north-road/) | Gardenvale · outbound | -37.900038, 145.006390 | — | VicRoads | Legacy URL |
| [North Kangaroo Ground–Warrandyte Road](https://straya.io/webcams/north-kangaroo-ground-warrandyte-road/) | North Warrandyte · north | -37.730281, 145.228696 | — | VicRoads | Legacy URL |
| [North Warrandyte Road](https://straya.io/webcams/north-warrandyte-road-north/) | North Warrandyte · north | -37.732927, 145.218069 | — | VicRoads | Legacy URL |
| [Princes Freeway (at Dohertys Road)](https://straya.io/webcams/princes-freeway-dohertys-road-west/) | Altona North · outbound | -37.837862, 144.798783 | — | VicRoads | Legacy URL |
| [Princes Highway (at Warrigal Road)](https://straya.io/webcams/princes-highway-warrigal-road-west/) | Oakleigh · inbound | -37.893196, 145.087953 | — | VicRoads | Legacy URL |
| [Princes Highway (at Wattletree Road)](https://straya.io/webcams/princes-highway-at-wattletree-road-west/) | Armadale · west | -37.860748, 145.015552 | — | VicRoads | Legacy URL |
| [Princes Street (at Nicholson Street)](https://straya.io/webcams/princes-street-nicholson-street-east/) | Fitzroy · east | -37.793024, 144.975908 | — | VicRoads | Legacy URL |
| [Princess Street (at Chandler Highway)](https://straya.io/webcams/princess-street-chandler-highway-south/) | Kew · south | -37.792781, 145.031555 | — | VicRoads | Legacy URL |
| [Punt Road (at Swan Street)](https://straya.io/webcams/punt-road-swan-street/) | Richmond · south | -37.824491, 144.989048 | — | VicRoads | Legacy URL |
| [Queens Road (at Lorne Street)](https://straya.io/webcams/queens-road-lorne-street/) | Melbourne · inbound | -37.850574, 144.978279 | — | VicRoads | Legacy URL |
| [Riversdale Road (at Burke Road)](https://straya.io/webcams/riversdale-road-burke-road-west/) | Camberwell · west | -37.831331, 145.056839 | — | VicRoads | Legacy URL |
| [Springvale Road (at Ferntree Gully Road)](https://straya.io/webcams/springvale-road-ferntree-gully-road/) | Mulgrave · north | -37.903663, 145.161183 | — | VicRoads | Legacy URL |
| [Springvale Road (at Maroondah Highway)](https://straya.io/webcams/springvale-road-maroondah-highway-south/) | Nunawading · south | -37.818660, 145.176162 | — | VicRoads | Legacy URL |
| [St Georges Road (at Bell Street)](https://straya.io/webcams/st-georges-road-bell-street-south/) | Preston · south | -37.744425, 144.997598 | — | VicRoads | Legacy URL |
| [St Kilda Road (at Punt Road)](https://straya.io/webcams/st-kilda-road-punt-road-south/) | Melbourne · south | -37.855384, 144.982959 | — | VicRoads | Legacy URL |
| [Tullamarine Freeway (at Bulla Road)](https://straya.io/webcams/tullamarine-freeway-bulla-road/) | Strathmore · outbound | -37.735788, 144.904572 | — | VicRoads | Legacy URL |
| [Tullamarine Freeway (at Mickleham Road)](https://straya.io/webcams/tullamarine-freeway-mickleham-road-north/) | Westmeadows · outbound | -37.689325, 144.880915 | — | VicRoads | Legacy URL |
| [Victoria Street](https://straya.io/webcams/victoria-street-south/) | Brunswick West · south | -37.758629, 144.937932 | — | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam10.jpg) |
| [Warrandyte Road](https://straya.io/webcams/warrandyte-road-south/) | North Warrandyte · south | -37.733127, 145.218069 | — | VicRoads | Legacy URL |
| [West Gate Bridge (at West Tower)](https://straya.io/webcams/west-gate-bridge-west-tower-east/) | Spotswood · east | -37.828920, 144.897355 | — | VicRoads | Legacy URL |
| [West Gate Freeway (at Williamstown Road)](https://straya.io/webcams/west-gate-freeway-williamstown-road/) | Yarraville · inbound | -37.825444, 144.881383 | — | VicRoads | Legacy URL |
| [Western Highway/Ballarat Road (at Western Ring Road)](https://straya.io/webcams/western-highway-ballarat-road-western-ring-road/) | Ardeer · outbound | -37.769980, 144.795398 | — | VicRoads | Legacy URL |
| [Western Ring Road (at Airport Drive)](https://straya.io/webcams/western-ring-road-airport-drive/) | Tullamarine · west | -37.715614, 144.875106 | — | VicRoads | Legacy URL |
| [Western Ring Road (at Hume Highway)](https://straya.io/webcams/western-ring-road-hume-highway-east/) | Fawkner · east | -37.691630, 144.958852 | — | VicRoads | Legacy URL |
| [Western Ring Road (at Tilburn Road)](https://straya.io/webcams/western-ring-road-tilburn-road/) | Derrimut · inbound | -37.782210, 144.790692 | — | VicRoads | Legacy URL |
| [Yarra Boulevard](https://straya.io/webcams/yarra-boulevard-west/) | Burnley · west | -37.831051, 145.019211 | — | CityLink | [Current](https://cmlwebcam.transurban.com/wimages/webcam14.jpg) |
