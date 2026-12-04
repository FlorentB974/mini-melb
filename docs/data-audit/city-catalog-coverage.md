# City of Melbourne dataset coverage audit

Reviewed 29 November 2026. The live City catalog listed **240 datasets**. The current Mini Melb catalog rules produce **148 layers from 145 source datasets**. Four rooftop overlays share one source. The bundled catalog produces the same totals. The remaining **95 sources** have no layer. [City Explore API catalog](https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets?limit=1) · [Map layer loader](../../dist/city-data.mjs)

| Representation | City datasets | Map layers |
| --- | ---: | ---: |
| API geometry | 112 | 112 |
| Geographic joins | 26 | 26 |
| Latitude and longitude | 1 | 1 |
| Prepared polygons or raster overlays | 3 | 6 |
| Tile coverage outlines | 3 | 3 |
| Total | 145 | 148 |

The excluded sources comprise 12 with unspecified reuse terms in the current catalog, 20 with a published licence and no API records, and 63 with a published licence and tabular records lacking a supported map representation. 10 of the 12 sources with unspecified terms declare a geographic field. Confirm their reuse terms and usable feature coverage before adding them. [City catalog](https://data.melbourne.vic.gov.au/explore/)

The comparison uses dataset IDs and the loader’s exact catalog rules. The counts describe layer availability. Export limits, display windows, geographic scope, and data availability determine the features a layer shows. The audit checked the catalog and selected joins. Full runtime testing is a separate verification step for individual layers.

## Decisions for review

### 3D and aerial imagery

- **Stylised 3D streets.** The map already draws polygons from the 2023 Building Footprints dataset. Its live records show capture dates from 2018 to 2023. The City’s API exposes tier elevations and `footprint_extrusion` and `structure_extrusion`. An optional MapLibre `fill-extrusion` layer is the simplest starting point for a stylised skyline. Ground and stacked-tier elevations need a common reference. [City building footprints](https://data.melbourne.vic.gov.au/explore/dataset/2023-building-footprints/) · [MapLibre 3D buildings example](https://maplibre.org/maplibre-gl-js/docs/examples/display-buildings-in-3d/)
- **Photorealistic 3D.** The 2018 mesh and point cloud and the City’s digital surface model currently appear as tile outlines. The City’s 2020 mesh publishes regional OBJ and SLPK packages. A Three.js layer can render a small, georeferenced mesh alongside the existing map. A locally converted mesh pilot could test alignment, loading, and readability with the live overlays. [2020 City photomesh](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-3d-textured-mesh-photomesh-2020/) · [MapLibre and Three.js example](https://maplibre.org/maplibre-gl-js/docs/examples/add-3d-tiles-3d-objects-and-models-using-threejs/) · [Formats and implementation assessment](threejs-and-3d-data.md)
- **Aerial imagery.** The City describes its May 2020 capture as the latest aerial imagery it can make available under its current licensing arrangements. Its georeferenced JPEG2000 archive is listed at 45 GB. The 2018 aerial is another JPEG2000 archive. The 2019 aerial uses ECW, and the 2019 false-colour composite uses TIFF. Prepare historical raster tiles for browser display and retain the capture date. [2020 aerial imagery](https://data.melbourne.vic.gov.au/explore/dataset/2020-aerial-imagery-true-ortho/) · [2018 aerial imagery](https://data.melbourne.vic.gov.au/explore/dataset/2018-aerial-imagery-true-ortho/) · [2019 aerial imagery](https://data.melbourne.vic.gov.au/explore/dataset/2019-aerial-imagery/) · [2019 false-colour composite](https://data.melbourne.vic.gov.au/explore/dataset/2019-false-colour-composite-aerial-imagery/)
- **Historic maps.** The City’s 24 fire-plan sheets depict the 1888 CBD and are already georeferenced JPEG2000 files. They are candidates for a dated historical raster layer. [Mahlstedt fire plans](https://data.melbourne.vic.gov.au/explore/dataset/mahlstedts-fire-plans-of-melbourne-1888/)

### Location matching and survey coverage

- **Building permits.** Compared the 100 most recent permit records with 15,368 property-boundary address records. Uppercasing and normalising punctuation and whitespace yielded 67 unique matches and 33 misses. The source also includes some work outside the municipality. A reliable adapter needs address resolution, scope checks, and a clear match rate. The same comparison found zero exact matches for the 275 City lease records. [Building permits](https://data.melbourne.vic.gov.au/explore/dataset/building-permits/) · [Property boundaries](https://data.melbourne.vic.gov.au/explore/dataset/property-boundaries/) · [City property leases](https://data.melbourne.vic.gov.au/explore/dataset/properties-leased-by-city-of-melbourne/)
- **Parking restrictions.** The published legacy join references `bay_id`. Current sensor records expose `kerbsideid`. A numeric comparison yielded 76 shared values across 4,263 distinct legacy bay IDs and 6,324 current kerbside IDs. A verified crosswalk is needed to attach restrictions to current bays. [Legacy restrictions](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-park-bay-restrictions/) · [Current sensors](https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/)
- **Service requests.** The resolution-time source lends itself to suburb summaries, subject to matching the published suburb labels and accounting for the 24,894 of 46,479 records with no suburb. Show the share of records with an assigned suburb alongside any map. [Requests with resolution time](https://data.melbourne.vic.gov.au/explore/dataset/customer-service-requests-with-resolution-time/)
- **Historical readings.** Bike-share readings and the 2022 soil archive warrant a documented match to station or sensor geometry from the same period. Parking archives similarly need historic bay geometry. [Bike-share station readings](https://data.melbourne.vic.gov.au/explore/dataset/melbourne-bike-share-station-readings-2011-2017/) · [2022 soil sensor archive](https://data.melbourne.vic.gov.au/explore/dataset/soil-sensor-readings-historical-data-2022/)

## Dataset register

Each row links to the owning City source. Counts are the catalog’s reported record totals. Prepared assets and externally linked archives can have zero API rows.

### Sources without a layer

| City dataset | Licence | API records | Coverage decision |
| --- | --- | ---: | --- |
| [2018-aerial-imagery-true-ortho](https://data.melbourne.vic.gov.au/explore/dataset/2018-aerial-imagery-true-ortho/) | CC BY | 0 | Georeferenced JPEG2000 archive. Prepare historical raster tiles. |
| [2019-aerial-imagery](https://data.melbourne.vic.gov.au/explore/dataset/2019-aerial-imagery/) | CC BY | 0 | Georeferenced ECW archive. Verify decoding support and prepare raster tiles. |
| [2019-false-colour-composite-aerial-imagery](https://data.melbourne.vic.gov.au/explore/dataset/2019-false-colour-composite-aerial-imagery/) | CC BY | 0 | Georeferenced TIFF. Prepare dated raster tiles with original colour context. |
| [2020-aerial-imagery-true-ortho](https://data.melbourne.vic.gov.au/explore/dataset/2020-aerial-imagery-true-ortho/) | CC BY | 0 | Georeferenced JPEG2000 archive. Prepare raster tiles before display. |
| [argyle-square-air-quality](https://data.melbourne.vic.gov.au/explore/dataset/argyle-square-air-quality/) | Unspecified | 142,507 | Confirm reuse terms for declared `lat_long` geometry. |
| [argyle-square-sound-stage-activity-copy](https://data.melbourne.vic.gov.au/explore/dataset/argyle-square-sound-stage-activity-copy/) | Unspecified | 0 | Confirm reuse terms for declared `lat_long` geometry. |
| [bom-weather-at-olympic-park](https://data.melbourne.vic.gov.au/explore/dataset/bom-weather-at-olympic-park/) | Unspecified | 11,359 | Confirm reuse terms for declared `latlong` geometry. |
| [building-permits](https://data.melbourne.vic.gov.au/explore/dataset/building-permits/) | CC BY | 185,164 | Address join candidate. Recent sample had 67 unique exact matches per 100. |
| [business-establishments-and-jobs-data-by-business-size-and-anzsic-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-and-jobs-data-by-business-size-and-anzsic-in-municipality/) | CC BY | 1,686 | Municipality totals. Consider a count on the City boundary. |
| [business-establishments-and-jobs-data-by-business-size-and-clue-industry-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-and-jobs-data-by-business-size-and-clue-industry-in-municipality/) | CC BY | 1,802 | Municipality totals. Consider a count on the City boundary. |
| [business-establishments-per-anzsic-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-per-anzsic-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [cardboard-bales-collected-at-degraves-st-recycling-facility-2016](https://data.melbourne.vic.gov.au/explore/dataset/cardboard-bales-collected-at-degraves-st-recycling-facility-2016/) | CC BY | 53 | Named facility. Match the facility to a documented point for a site history. |
| [city-of-melbourne-3d-textured-mesh-photomesh-2020](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-3d-textured-mesh-photomesh-2020/) | CC BY | 0 | City supplies regional 3D packs. See the Three.js assessment. |
| [city-of-melbourne-liveability-and-social-indicators](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-liveability-and-social-indicators/) | CC BY | 319 | Tabular source. The current loader has no verified geographic field or join for it. |
| [city-of-melbourne-municipal-greenhouse-gas-emissions-2013-2020](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-municipal-greenhouse-gas-emissions-2013-2020/) | CC BY | 8 | Tabular source. The current loader has no verified geographic field or join for it. |
| [commingled-recycling-collected-at-centre-place-2016](https://data.melbourne.vic.gov.au/explore/dataset/commingled-recycling-collected-at-centre-place-2016/) | CC BY | 366 | Named facility. Match the facility to a documented point for a site history. |
| [commingled-recycling-collected-at-degraves-st-hub-2016](https://data.melbourne.vic.gov.au/explore/dataset/commingled-recycling-collected-at-degraves-st-hub-2016/) | CC BY | 366 | Named facility. Match the facility to a documented point for a site history. |
| [customer-service-requests-with-digital-channel-information](https://data.melbourne.vic.gov.au/explore/dataset/customer-service-requests-with-digital-channel-information/) | CC BY | 42,221 | Suburb aggregation candidate. Check missing values and use compatible boundaries. |
| [customer-service-requests-with-resolution-time](https://data.melbourne.vic.gov.au/explore/dataset/customer-service-requests-with-resolution-time/) | CC BY | 46,479 | Suburb aggregation candidate. 24,894 of 46,479 rows have no suburb. |
| [development-activity-model-sketchup-massing](https://data.melbourne.vic.gov.au/explore/dataset/development-activity-model-sketchup-massing/) | CC BY | 0 | Published SketchUp massing. Current companion footprints have geographic geometry. |
| [environmental-resources-consumed-including-air-travel-chemicals-electricity-fuel](https://data.melbourne.vic.gov.au/explore/dataset/environmental-resources-consumed-including-air-travel-chemicals-electricity-fuel/) | CC BY | 9,474 | Tabular source. The current loader has no verified geographic field or join for it. |
| [estimated-greenhouse-gas-emissions-generated-by-degraves-st-recycling-facility-2](https://data.melbourne.vic.gov.au/explore/dataset/estimated-greenhouse-gas-emissions-generated-by-degraves-st-recycling-facility-2/) | CC BY | 364 | Named facility. Match the facility to a documented point for a site history. |
| [event-permits-2014-2018-including-film-shoots-photo-shoots-weddings-christmas-pa](https://data.melbourne.vic.gov.au/explore/dataset/event-permits-2014-2018-including-film-shoots-photo-shoots-weddings-christmas-pa/) | CC BY | 2,827 | Place names require a checked match to venue or place geometry. |
| [families-with-children-profile-2016-aged-0-12-years](https://data.melbourne.vic.gov.au/explore/dataset/families-with-children-profile-2016-aged-0-12-years/) | CC BY | 671 | Tabular source. The current loader has no verified geographic field or join for it. |
| [fees-and-charges-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/fees-and-charges-2014-15/) | CC BY | 1,854 | Tabular source. The current loader has no verified geographic field or join for it. |
| [floor-space-per-anzsic-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/floor-space-per-anzsic-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [floor-space-per-clue-industry-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/floor-space-per-clue-industry-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [floor-space-per-space-use-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/floor-space-per-space-use-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [greenhouse-gas-conversion-factors-for-environmental-reporting-with-sources](https://data.melbourne.vic.gov.au/explore/dataset/greenhouse-gas-conversion-factors-for-environmental-reporting-with-sources/) | CC BY | 27 | Tabular source. The current loader has no verified geographic field or join for it. |
| [guppy](https://data.melbourne.vic.gov.au/explore/dataset/guppy/) | Unspecified | 155,764 | Confirm reuse terms for declared `lat_long` geometry. |
| [high-rise-residents-profile-2016](https://data.melbourne.vic.gov.au/explore/dataset/high-rise-residents-profile-2016/) | CC BY | 3,389 | Tabular source. The current loader has no verified geographic field or join for it. |
| [indicators-of-quality-of-life-and-city-services-by-year](https://data.melbourne.vic.gov.au/explore/dataset/indicators-of-quality-of-life-and-city-services-by-year/) | CC BY | 100 | Tabular source. The current loader has no verified geographic field or join for it. |
| [indicators-of-wellbeing-by-year-future-melbourne](https://data.melbourne.vic.gov.au/explore/dataset/indicators-of-wellbeing-by-year-future-melbourne/) | CC BY | 88 | Tabular source. The current loader has no verified geographic field or join for it. |
| [insect-records-in-the-city-of-melbourne-from-little-things-that-run-the-city](https://data.melbourne.vic.gov.au/explore/dataset/insect-records-in-the-city-of-melbourne-from-little-things-that-run-the-city/) | CC BY | 1,295 | Named locations require a checked match and a stated precision. |
| [jobs-per-anzsic-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/jobs-per-anzsic-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [jobs-per-clue-industry-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/jobs-per-clue-industry-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [jobs-per-space-use-in-municipality](https://data.melbourne.vic.gov.au/explore/dataset/jobs-per-space-use-in-municipality/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [mahlstedts-fire-plans-of-melbourne-1888](https://data.melbourne.vic.gov.au/explore/dataset/mahlstedts-fire-plans-of-melbourne-1888/) | CC BY | 0 | Set of 24 georeferenced JPEG2000 sheets. Prepare historic raster tiles. |
| [median-house-prices-by-transfer-year-from-2000-2016](https://data.melbourne.vic.gov.au/explore/dataset/median-house-prices-by-transfer-year-from-2000-2016/) | CC BY | 34 | Tabular source. The current loader has no verified geographic field or join for it. |
| [median-house-prices-by-type-and-sale-year](https://data.melbourne.vic.gov.au/explore/dataset/median-house-prices-by-type-and-sale-year/) | CC BY | 34 | Tabular source. The current loader has no verified geographic field or join for it. |
| [melbourne-bike-share-station-readings-2011-2017](https://data.melbourne.vic.gov.au/explore/dataset/melbourne-bike-share-station-readings-2011-2017/) | CC BY | 0 | Archive published outside the records endpoint. Verify station keys and matching vintages. |
| [melbourne-conversations-past-events-2001-2017](https://data.melbourne.vic.gov.au/explore/dataset/melbourne-conversations-past-events-2001-2017/) | CC BY | 296 | Tabular source. The current loader has no verified geographic field or join for it. |
| [melbourne-testbed-devices-reference-list](https://data.melbourne.vic.gov.au/explore/dataset/melbourne-testbed-devices-reference-list/) | Unspecified | 56 | Confirm reuse terms and a geographic link. |
| [melbourne-visitor-contact-stats](https://data.melbourne.vic.gov.au/explore/dataset/melbourne-visitor-contact-stats/) | CC BY | 476 | Tabular source. The current loader has no verified geographic field or join for it. |
| [meshed-sensor-type-1](https://data.melbourne.vic.gov.au/explore/dataset/meshed-sensor-type-1/) | Unspecified | 117,897 | Confirm reuse terms for declared `lat_long` geometry. |
| [meshed-sensor-type-2](https://data.melbourne.vic.gov.au/explore/dataset/meshed-sensor-type-2/) | Unspecified | 105,097 | Confirm reuse terms for declared `lat_long` geometry. |
| [meshed-sensor-type-3](https://data.melbourne.vic.gov.au/explore/dataset/meshed-sensor-type-3/) | Unspecified | 633,992 | Confirm reuse terms for declared `lat_long` geometry. |
| [microlabs-accelerometer-sensor-data](https://data.melbourne.vic.gov.au/explore/dataset/microlabs-accelerometer-sensor-data/) | Unspecified | 8,015 | Confirm reuse terms for declared `lat_long` geometry. |
| [microlabs-co2-sensor-data](https://data.melbourne.vic.gov.au/explore/dataset/microlabs-co2-sensor-data/) | Unspecified | 341,292 | Confirm reuse terms for declared `lat_long` geometry. |
| [microlabs-sound-sensor-data](https://data.melbourne.vic.gov.au/explore/dataset/microlabs-sound-sensor-data/) | Unspecified | 313,336 | Confirm reuse terms for declared `lat_long` geometry. |
| [multicultural-community-profile-2016](https://data.melbourne.vic.gov.au/explore/dataset/multicultural-community-profile-2016/) | CC BY | 2,374 | Tabular source. The current loader has no verified geographic field or join for it. |
| [new_clue_industry_establishments_for_com](https://data.melbourne.vic.gov.au/explore/dataset/new_clue_industry_establishments_for_com/) | CC BY | 23 | Municipality totals. Consider a count on the City boundary. |
| [older-people-profile-2016-60-years-and-over](https://data.melbourne.vic.gov.au/explore/dataset/older-people-profile-2016-60-years-and-over/) | CC BY | 548 | Tabular source. The current loader has no verified geographic field or join for it. |
| [on-street-car-park-bay-restrictions](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-park-bay-restrictions/) | CC BY | 4,263 | Requires a published crosswalk between legacy bay IDs and current sensors. |
| [on-street-car-parking-sensor-data-2011](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2011/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2012](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2012/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2013](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2013/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2014](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2014/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2015](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2015/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2016](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2016/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2017](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2017/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2018](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2018/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2019](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2019/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [on-street-car-parking-sensor-data-2020-jan-may](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-sensor-data-2020-jan-may/) | CC BY | 0 | Historical archive. Verify bay identifiers and historical geometry. |
| [organic-waste-collected-at-degraves-st-recycling-facility-2016](https://data.melbourne.vic.gov.au/explore/dataset/organic-waste-collected-at-degraves-st-recycling-facility-2016/) | CC BY | 366 | Named facility. Match the facility to a documented point for a site history. |
| [parking-bay-arrivals-and-departures-2014](https://data.melbourne.vic.gov.au/explore/dataset/parking-bay-arrivals-and-departures-2014/) | CC BY | 0 | Archive. Verify historic bay identifiers and geometry coverage. |
| [patents-2010-14-with-per-capita-count-standard-and-innovation-only](https://data.melbourne.vic.gov.au/explore/dataset/patents-2010-14-with-per-capita-count-standard-and-innovation-only/) | CC BY | 5 | Tabular source. The current loader has no verified geographic field or join for it. |
| [patents-by-postcode-2010-14-standard-and-innovation-only](https://data.melbourne.vic.gov.au/explore/dataset/patents-by-postcode-2010-14-standard-and-innovation-only/) | CC BY | 16 | Needs postal-area boundaries compatible with the source period. |
| [planned-capital-works-and-maintenance-2014-15-with-funding-sources](https://data.melbourne.vic.gov.au/explore/dataset/planned-capital-works-and-maintenance-2014-15-with-funding-sources/) | CC BY | 133 | Tabular source. The current loader has no verified geographic field or join for it. |
| [polystyrene-collected-at-degraves-st-recycling-facility-2016](https://data.melbourne.vic.gov.au/explore/dataset/polystyrene-collected-at-degraves-st-recycling-facility-2016/) | CC BY | 53 | Named facility. Match the facility to a documented point for a site history. |
| [pre-colonial-plant-list](https://data.melbourne.vic.gov.au/explore/dataset/pre-colonial-plant-list/) | CC BY | 1,067 | Tabular source. The current loader has no verified geographic field or join for it. |
| [properties-leased-by-city-of-melbourne](https://data.melbourne.vic.gov.au/explore/dataset/properties-leased-by-city-of-melbourne/) | CC BY | 275 | Address join candidate. All 275 rows missed the tested exact match. |
| [sdg-indicators](https://data.melbourne.vic.gov.au/explore/dataset/sdg-indicators/) | Unspecified | 1 | Confirm reuse terms and a geographic link. |
| [social-indicators-for-city-of-melbourne-residents-2018](https://data.melbourne.vic.gov.au/explore/dataset/social-indicators-for-city-of-melbourne-residents-2018/) | CC BY | 666 | Tabular source. The current loader has no verified geographic field or join for it. |
| [social-indicators-for-city-of-melbourne-residents-2019](https://data.melbourne.vic.gov.au/explore/dataset/social-indicators-for-city-of-melbourne-residents-2019/) | CC BY | 664 | Tabular source. The current loader has no verified geographic field or join for it. |
| [social-indicators-for-city-of-melbourne-residents-2020](https://data.melbourne.vic.gov.au/explore/dataset/social-indicators-for-city-of-melbourne-residents-2020/) | CC BY | 664 | Tabular source. The current loader has no verified geographic field or join for it. |
| [social-indicators-for-city-of-melbourne-residents-2021](https://data.melbourne.vic.gov.au/explore/dataset/social-indicators-for-city-of-melbourne-residents-2021/) | CC BY | 664 | Tabular source. The current loader has no verified geographic field or join for it. |
| [social-indicators-for-city-of-melbourne-residents-2022](https://data.melbourne.vic.gov.au/explore/dataset/social-indicators-for-city-of-melbourne-residents-2022/) | CC BY | 666 | Tabular source. The current loader has no verified geographic field or join for it. |
| [social-indicators-for-city-of-melbourne-residents-2023](https://data.melbourne.vic.gov.au/explore/dataset/social-indicators-for-city-of-melbourne-residents-2023/) | CC BY | 594 | Tabular source. The current loader has no verified geographic field or join for it. |
| [soil-sensor-readings-historical-data-2022](https://data.melbourne.vic.gov.au/explore/dataset/soil-sensor-readings-historical-data-2022/) | CC BY | 0 | ZIP archive. Verify its site identifiers and periods against mapped soil locations. |
| [sources-of-funding-operating-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/sources-of-funding-operating-2014-15/) | CC BY | 20 | Tabular source. The current loader has no verified geographic field or join for it. |
| [sources-of-funding-works](https://data.melbourne.vic.gov.au/explore/dataset/sources-of-funding-works/) | CC BY | 9 | Tabular source. The current loader has no verified geographic field or join for it. |
| [staff-counts-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/staff-counts-2014-15/) | CC BY | 52 | Tabular source. The current loader has no verified geographic field or join for it. |
| [staff-salary-and-wages-budget-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/staff-salary-and-wages-budget-2014-15/) | CC BY | 52 | Tabular source. The current loader has no verified geographic field or join for it. |
| [standard-balance-sheet-2013-14](https://data.melbourne.vic.gov.au/explore/dataset/standard-balance-sheet-2013-14/) | CC BY | 72 | Tabular source. The current loader has no verified geographic field or join for it. |
| [standard-income-statement-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/standard-income-statement-2014-15/) | CC BY | 128 | Tabular source. The current loader has no verified geographic field or join for it. |
| [standard-statement-of-cash-flows-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/standard-statement-of-cash-flows-2014-15/) | CC BY | 74 | Tabular source. The current loader has no verified geographic field or join for it. |
| [statement-of-capital-works-program-2014-15](https://data.melbourne.vic.gov.au/explore/dataset/statement-of-capital-works-program-2014-15/) | CC BY | 76 | Tabular source. The current loader has no verified geographic field or join for it. |
| [statement-of-changes-in-equity-2015-2018](https://data.melbourne.vic.gov.au/explore/dataset/statement-of-changes-in-equity-2015-2018/) | CC BY | 32 | Tabular source. The current loader has no verified geographic field or join for it. |
| [tertiary-students-profile-2019](https://data.melbourne.vic.gov.au/explore/dataset/tertiary-students-profile-2019/) | CC BY | 126 | Tabular source. The current loader has no verified geographic field or join for it. |
| [threatened-plant-living-collection-plan](https://data.melbourne.vic.gov.au/explore/dataset/threatened-plant-living-collection-plan/) | CC BY | 200 | Tabular source. The current loader has no verified geographic field or join for it. |
| [waste-collected-per-month](https://data.melbourne.vic.gov.au/explore/dataset/waste-collected-per-month/) | CC BY | 132 | Tabular source. The current loader has no verified geographic field or join for it. |
| [waste-processed-by-dehydrator-at-degraves-st-recycling-facility-2016](https://data.melbourne.vic.gov.au/explore/dataset/waste-processed-by-dehydrator-at-degraves-st-recycling-facility-2016/) | CC BY | 363 | Named facility. Match the facility to a documented point for a site history. |
| [workers-profile-2016](https://data.melbourne.vic.gov.au/explore/dataset/workers-profile-2016/) | CC BY | 2,438 | Tabular source. The current loader has no verified geographic field or join for it. |
| [younger-people-profile-2016-15-24-years](https://data.melbourne.vic.gov.au/explore/dataset/younger-people-profile-2016-15-24-years/) | CC BY | 436 | Tabular source. The current loader has no verified geographic field or join for it. |

### Sources represented in the map

| City dataset | Representation |
| --- | --- |
| [2018-building-footprints](https://data.melbourne.vic.gov.au/explore/dataset/2018-building-footprints/) | API geometry |
| [2020-building-footprints](https://data.melbourne.vic.gov.au/explore/dataset/2020-building-footprints/) | API geometry |
| [2023-building-footprints](https://data.melbourne.vic.gov.au/explore/dataset/2023-building-footprints/) | API geometry |
| [annual-bike-counts-super-tuesday](https://data.melbourne.vic.gov.au/explore/dataset/annual-bike-counts-super-tuesday/) | API geometry |
| [assets-for-environmental-reporting](https://data.melbourne.vic.gov.au/explore/dataset/assets-for-environmental-reporting/) | API geometry |
| [bars-and-pubs-with-patron-capacity](https://data.melbourne.vic.gov.au/explore/dataset/bars-and-pubs-with-patron-capacity/) | API geometry |
| [bat-records-in-fitzroy-gardens-and-royal-botanic-gardens-2010](https://data.melbourne.vic.gov.au/explore/dataset/bat-records-in-fitzroy-gardens-and-royal-botanic-gardens-2010/) | API geometry |
| [bicycle-network](https://data.melbourne.vic.gov.au/explore/dataset/bicycle-network/) | API geometry |
| [bicycle-routes-including-informal-on-road-and-off-road-routes](https://data.melbourne.vic.gov.au/explore/dataset/bicycle-routes-including-informal-on-road-and-off-road-routes/) | API geometry |
| [bike-share-dock-locations](https://data.melbourne.vic.gov.au/explore/dataset/bike-share-dock-locations/) | API geometry |
| [bioblitz-2016](https://data.melbourne.vic.gov.au/explore/dataset/bioblitz-2016/) | API geometry |
| [bird-survey-results-for-areas-in-the-city-of-melbourne-february-and-march-2018](https://data.melbourne.vic.gov.au/explore/dataset/bird-survey-results-for-areas-in-the-city-of-melbourne-february-and-march-2018/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2011-baseline](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2011-baseline/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2016-projection-b](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2016-projection-b/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2016-projection-r](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2016-projection-r/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2021-projection-b](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2021-projection-b/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2021-projection-r](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2021-projection-r/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2026-projection-b](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2026-projection-b/) | API geometry |
| [block-level-energy-consumption-modelled-on-building-attributes-2026-projection-r](https://data.melbourne.vic.gov.au/explore/dataset/block-level-energy-consumption-modelled-on-building-attributes-2026-projection-r/) | API geometry |
| [blocks-for-census-of-land-use-and-employment-clue](https://data.melbourne.vic.gov.au/explore/dataset/blocks-for-census-of-land-use-and-employment-clue/) | API geometry |
| [bookable-banner-poles](https://data.melbourne.vic.gov.au/explore/dataset/bookable-banner-poles/) | API geometry |
| [building-outlines-20140](https://data.melbourne.vic.gov.au/explore/dataset/building-outlines-20140/) | API geometry |
| [building-outlines-2015](https://data.melbourne.vic.gov.au/explore/dataset/building-outlines-2015/) | API geometry |
| [buildings-with-name-age-size-accessibility-and-bicycle-facilities](https://data.melbourne.vic.gov.au/explore/dataset/buildings-with-name-age-size-accessibility-and-bicycle-facilities/) | API geometry |
| [bus-stops](https://data.melbourne.vic.gov.au/explore/dataset/bus-stops/) | API geometry |
| [bus-stops-for-melbourne-visitor-shuttle](https://data.melbourne.vic.gov.au/explore/dataset/bus-stops-for-melbourne-visitor-shuttle/) | API geometry |
| [business-establishments-and-jobs-data-by-business-size-and-anzsic](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-and-jobs-data-by-business-size-and-anzsic/) | Geographic join |
| [business-establishments-and-jobs-data-by-business-size-and-clue-industry](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-and-jobs-data-by-business-size-and-clue-industry/) | Geographic join |
| [business-establishments-per-block-by-anzsic](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-per-block-by-anzsic/) | Geographic join |
| [business-establishments-per-block-by-clue-industry](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-per-block-by-clue-industry/) | Geographic join |
| [business-establishments-with-address-and-industry-classification](https://data.melbourne.vic.gov.au/explore/dataset/business-establishments-with-address-and-industry-classification/) | API geometry |
| [butterfly-biodiversity-survey-2017](https://data.melbourne.vic.gov.au/explore/dataset/butterfly-biodiversity-survey-2017/) | API geometry |
| [cafes-and-restaurants-with-seating-capacity](https://data.melbourne.vic.gov.au/explore/dataset/cafes-and-restaurants-with-seating-capacity/) | API geometry |
| [childcare-centres](https://data.melbourne.vic.gov.au/explore/dataset/childcare-centres/) | API geometry |
| [city-circle-tram-route](https://data.melbourne.vic.gov.au/explore/dataset/city-circle-tram-route/) | API geometry |
| [city-circle-tram-stops](https://data.melbourne.vic.gov.au/explore/dataset/city-circle-tram-stops/) | API geometry |
| [city-of-melbourne-3d-point-cloud-2018](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-3d-point-cloud-2018/) | Tile coverage outlines |
| [city-of-melbourne-3d-textured-mesh-photomesh-2018](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-3d-textured-mesh-photomesh-2018/) | Tile coverage outlines |
| [city-of-melbourne-dwellings-and-household-forecasts-by-small-area-2020-2040](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-dwellings-and-household-forecasts-by-small-area-2020-2040/) | Geographic join |
| [city-of-melbourne-floor-space-forecasts-by-small-area-2020-2040](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-floor-space-forecasts-by-small-area-2020-2040/) | Geographic join |
| [city-of-melbourne-jobs-forecasts-by-small-area-2020-2040](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-jobs-forecasts-by-small-area-2020-2040/) | Geographic join |
| [city-of-melbourne-population-forecasts-by-small-area-2020-2040](https://data.melbourne.vic.gov.au/explore/dataset/city-of-melbourne-population-forecasts-by-small-area-2020-2040/) | Geographic join |
| [coworking-spaces](https://data.melbourne.vic.gov.au/explore/dataset/coworking-spaces/) | API geometry |
| [development-activity-model-footprints](https://data.melbourne.vic.gov.au/explore/dataset/development-activity-model-footprints/) | API geometry |
| [development-activity-monitor](https://data.melbourne.vic.gov.au/explore/dataset/development-activity-monitor/) | API geometry |
| [digital-surface-model](https://data.melbourne.vic.gov.au/explore/dataset/digital-surface-model/) | Tile coverage outlines |
| [drainpipes](https://data.melbourne.vic.gov.au/explore/dataset/drainpipes/) | API geometry |
| [drinking-fountains](https://data.melbourne.vic.gov.au/explore/dataset/drinking-fountains/) | API geometry |
| [employment-by-block-by-anzsic](https://data.melbourne.vic.gov.au/explore/dataset/employment-by-block-by-anzsic/) | Geographic join |
| [employment-by-block-by-clue-industry](https://data.melbourne.vic.gov.au/explore/dataset/employment-by-block-by-clue-industry/) | Geographic join |
| [employment-by-block-by-space-use](https://data.melbourne.vic.gov.au/explore/dataset/employment-by-block-by-space-use/) | Geographic join |
| [feature-lighting-including-light-type-wattage-and-location](https://data.melbourne.vic.gov.au/explore/dataset/feature-lighting-including-light-type-wattage-and-location/) | API geometry |
| [fire-hydrants](https://data.melbourne.vic.gov.au/explore/dataset/fire-hydrants/) | API geometry |
| [floor-space-by-block-by-anzsic](https://data.melbourne.vic.gov.au/explore/dataset/floor-space-by-block-by-anzsic/) | Geographic join |
| [floor-space-by-block-by-clue-industry](https://data.melbourne.vic.gov.au/explore/dataset/floor-space-by-block-by-clue-industry/) | Geographic join |
| [floor-space-by-use-by-block](https://data.melbourne.vic.gov.au/explore/dataset/floor-space-by-use-by-block/) | Geographic join |
| [footpath-steepness](https://data.melbourne.vic.gov.au/explore/dataset/footpath-steepness/) | API geometry |
| [footpaths](https://data.melbourne.vic.gov.au/explore/dataset/footpaths/) | API geometry |
| [former-creeks-in-melbourne-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/former-creeks-in-melbourne-urban-forest/) | API geometry |
| [former-lakes-and-wetlands-in-melbourne](https://data.melbourne.vic.gov.au/explore/dataset/former-lakes-and-wetlands-in-melbourne/) | API geometry |
| [free-and-cheap-support-services-with-opening-hours-public-transport-and-parking-](https://data.melbourne.vic.gov.au/explore/dataset/free-and-cheap-support-services-with-opening-hours-public-transport-and-parking-/) | API geometry |
| [garbage-collection-zones](https://data.melbourne.vic.gov.au/explore/dataset/garbage-collection-zones/) | API geometry |
| [house-prices-by-small-area-sale-year](https://data.melbourne.vic.gov.au/explore/dataset/house-prices-by-small-area-sale-year/) | Geographic join |
| [house-prices-by-small-area-transfer-year](https://data.melbourne.vic.gov.au/explore/dataset/house-prices-by-small-area-transfer-year/) | Geographic join |
| [landmarks-and-places-of-interest-including-schools-theatres-health-services-spor](https://data.melbourne.vic.gov.au/explore/dataset/landmarks-and-places-of-interest-including-schools-theatres-health-services-spor/) | API geometry |
| [laneways-with-greening-potential](https://data.melbourne.vic.gov.au/explore/dataset/laneways-with-greening-potential/) | API geometry |
| [litter-traps](https://data.melbourne.vic.gov.au/explore/dataset/litter-traps/) | API geometry |
| [live-music-venues](https://data.melbourne.vic.gov.au/explore/dataset/live-music-venues/) | API geometry |
| [marine-berths](https://data.melbourne.vic.gov.au/explore/dataset/marine-berths/) | API geometry |
| [microclimate-sensor-locations](https://data.melbourne.vic.gov.au/explore/dataset/microclimate-sensor-locations/) | API geometry |
| [microclimate-sensor-readings](https://data.melbourne.vic.gov.au/explore/dataset/microclimate-sensor-readings/) | Geographic join |
| [microclimate-sensors-data](https://data.melbourne.vic.gov.au/explore/dataset/microclimate-sensors-data/) | API geometry |
| [municipal-boundary](https://data.melbourne.vic.gov.au/explore/dataset/municipal-boundary/) | API geometry |
| [off-street-car-parks-with-capacity-and-type](https://data.melbourne.vic.gov.au/explore/dataset/off-street-car-parks-with-capacity-and-type/) | API geometry |
| [on-street-car-parking-meters-with-location](https://data.melbourne.vic.gov.au/explore/dataset/on-street-car-parking-meters-with-location/) | API geometry |
| [on-street-parking-bay-sensors](https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/) | API geometry |
| [on-street-parking-bays](https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bays/) | API geometry |
| [outdoor-artworks](https://data.melbourne.vic.gov.au/explore/dataset/outdoor-artworks/) | API geometry |
| [outdoor-non-smoking-zones](https://data.melbourne.vic.gov.au/explore/dataset/outdoor-non-smoking-zones/) | API geometry |
| [parking-restrictions-southeast-cbd-only-2014](https://data.melbourne.vic.gov.au/explore/dataset/parking-restrictions-southeast-cbd-only-2014/) | API geometry |
| [parking-zones-linked-to-street-segments](https://data.melbourne.vic.gov.au/explore/dataset/parking-zones-linked-to-street-segments/) | Geographic join |
| [pay-stay-parking-restrictions](https://data.melbourne.vic.gov.au/explore/dataset/pay-stay-parking-restrictions/) | Geographic join |
| [pay-stay-zones-linked-to-street-segments](https://data.melbourne.vic.gov.au/explore/dataset/pay-stay-zones-linked-to-street-segments/) | Geographic join |
| [pedestrian-counting-system-monthly-counts-per-hour](https://data.melbourne.vic.gov.au/explore/dataset/pedestrian-counting-system-monthly-counts-per-hour/) | API geometry |
| [pedestrian-counting-system-past-hour-counts-per-minute](https://data.melbourne.vic.gov.au/explore/dataset/pedestrian-counting-system-past-hour-counts-per-minute/) | Geographic join |
| [pedestrian-counting-system-sensor-locations](https://data.melbourne.vic.gov.au/explore/dataset/pedestrian-counting-system-sensor-locations/) | API geometry |
| [pedestrian-network](https://data.melbourne.vic.gov.au/explore/dataset/pedestrian-network/) | API geometry |
| [plaques-located-at-the-shrine-of-remembrance](https://data.melbourne.vic.gov.au/explore/dataset/plaques-located-at-the-shrine-of-remembrance/) | API geometry |
| [playgrounds](https://data.melbourne.vic.gov.au/explore/dataset/playgrounds/) | API geometry |
| [postcodes](https://data.melbourne.vic.gov.au/explore/dataset/postcodes/) | API geometry |
| [properties-owned-by-city-of-melbourne-2014-values-over-25-million-only](https://data.melbourne.vic.gov.au/explore/dataset/properties-owned-by-city-of-melbourne-2014-values-over-25-million-only/) | API geometry |
| [property-boundaries](https://data.melbourne.vic.gov.au/explore/dataset/property-boundaries/) | API geometry |
| [property-level-energy-consumption-modelled-on-building-attributes-baseline-2011-](https://data.melbourne.vic.gov.au/explore/dataset/property-level-energy-consumption-modelled-on-building-attributes-baseline-2011-/) | API geometry |
| [public-artworks-fountains-and-monuments](https://data.melbourne.vic.gov.au/explore/dataset/public-artworks-fountains-and-monuments/) | API geometry |
| [public-barbecues](https://data.melbourne.vic.gov.au/explore/dataset/public-barbecues/) | API geometry |
| [public-memorials-and-sculptures](https://data.melbourne.vic.gov.au/explore/dataset/public-memorials-and-sculptures/) | API geometry |
| [public-open-space-contribution-register](https://data.melbourne.vic.gov.au/explore/dataset/public-open-space-contribution-register/) | API geometry |
| [public-toilets](https://data.melbourne.vic.gov.au/explore/dataset/public-toilets/) | API geometry |
| [pumping-station-locations](https://data.melbourne.vic.gov.au/explore/dataset/pumping-station-locations/) | API geometry |
| [renewals-for-nature-city-of-melbourne-garden-bed-inventory-2024](https://data.melbourne.vic.gov.au/explore/dataset/renewals-for-nature-city-of-melbourne-garden-bed-inventory-2024/) | Prepared attachment polygons |
| [residential-dwellings](https://data.melbourne.vic.gov.au/explore/dataset/residential-dwellings/) | API geometry |
| [residents-profiles-by-clue-small-area](https://data.melbourne.vic.gov.au/explore/dataset/residents-profiles-by-clue-small-area/) | Geographic join |
| [road-corridors](https://data.melbourne.vic.gov.au/explore/dataset/road-corridors/) | API geometry |
| [road-segment](https://data.melbourne.vic.gov.au/explore/dataset/road-segment/) | API geometry |
| [road-segments-with-surface-type](https://data.melbourne.vic.gov.au/explore/dataset/road-segments-with-surface-type/) | API geometry |
| [rooftops-with-environmental-retrofitting-opportunities-rooftop-project](https://data.melbourne.vic.gov.au/explore/dataset/rooftops-with-environmental-retrofitting-opportunities-rooftop-project/) | Prepared raster overlays (4) |
| [self-guided-walks](https://data.melbourne.vic.gov.au/explore/dataset/self-guided-walks/) | API geometry |
| [sensor-readings-with-temperature-light-humidity-every-5-minutes-at-8-locations-t](https://data.melbourne.vic.gov.au/explore/dataset/sensor-readings-with-temperature-light-humidity-every-5-minutes-at-8-locations-t/) | API geometry |
| [sign-panels-non-parking](https://data.melbourne.vic.gov.au/explore/dataset/sign-panels-non-parking/) | API geometry |
| [sign-plates-located-in-each-parking-zone](https://data.melbourne.vic.gov.au/explore/dataset/sign-plates-located-in-each-parking-zone/) | Geographic join |
| [sign-plates-located-in-each-pay-stay-zone](https://data.melbourne.vic.gov.au/explore/dataset/sign-plates-located-in-each-pay-stay-zone/) | Geographic join |
| [small-areas-for-census-of-land-use-and-employment-clue](https://data.melbourne.vic.gov.au/explore/dataset/small-areas-for-census-of-land-use-and-employment-clue/) | API geometry |
| [soil-sensor-locations](https://data.melbourne.vic.gov.au/explore/dataset/soil-sensor-locations/) | API geometry |
| [soil-sensor-readings-historical-data](https://data.melbourne.vic.gov.au/explore/dataset/soil-sensor-readings-historical-data/) | Geographic join |
| [soil-textures-at-various-depths](https://data.melbourne.vic.gov.au/explore/dataset/soil-textures-at-various-depths/) | API geometry |
| [soil-types-by-area-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/soil-types-by-area-urban-forest/) | API geometry |
| [stormwater-pits](https://data.melbourne.vic.gov.au/explore/dataset/stormwater-pits/) | API geometry |
| [street-addresses](https://data.melbourne.vic.gov.au/explore/dataset/street-addresses/) | API geometry |
| [street-furniture-including-bollards-bicycle-rails-bins-drinking-fountains-horse-](https://data.melbourne.vic.gov.au/explore/dataset/street-furniture-including-bollards-bicycle-rails-bins-drinking-fountains-horse-/) | API geometry |
| [street-lights-with-emitted-lux-level-council-owned-lights-only](https://data.melbourne.vic.gov.au/explore/dataset/street-lights-with-emitted-lux-level-council-owned-lights-only/) | API geometry |
| [street-names](https://data.melbourne.vic.gov.au/explore/dataset/street-names/) | API geometry |
| [super-sunday-bike-count](https://data.melbourne.vic.gov.au/explore/dataset/super-sunday-bike-count/) | Latitude and longitude |
| [syringe-bin-locations](https://data.melbourne.vic.gov.au/explore/dataset/syringe-bin-locations/) | API geometry |
| [tactile-ground-surface-indicator](https://data.melbourne.vic.gov.au/explore/dataset/tactile-ground-surface-indicator/) | API geometry |
| [taxi-ranks](https://data.melbourne.vic.gov.au/explore/dataset/taxi-ranks/) | API geometry |
| [thermal-image-2012](https://data.melbourne.vic.gov.au/explore/dataset/thermal-image-2012/) | Prepared raster overlay |
| [traffic-count-vehicle-classification-2014-2017](https://data.melbourne.vic.gov.au/explore/dataset/traffic-count-vehicle-classification-2014-2017/) | Geographic join |
| [tram-tracks](https://data.melbourne.vic.gov.au/explore/dataset/tram-tracks/) | API geometry |
| [transport-activity-counts](https://data.melbourne.vic.gov.au/explore/dataset/transport-activity-counts/) | API geometry |
| [transport-activity-counts-copy](https://data.melbourne.vic.gov.au/explore/dataset/transport-activity-counts-copy/) | API geometry |
| [tree-canopies-2008-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2008-urban-forest/) | API geometry |
| [tree-canopies-2011-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2011-urban-forest/) | API geometry |
| [tree-canopies-2013](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2013/) | API geometry |
| [tree-canopies-2014](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2014/) | API geometry |
| [tree-canopies-2015-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2015-urban-forest/) | API geometry |
| [tree-canopies-2016-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2016-urban-forest/) | API geometry |
| [tree-canopies-2018-entire-municipal-area-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2018-entire-municipal-area-urban-forest/) | API geometry |
| [tree-canopies-2019](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2019/) | API geometry |
| [tree-canopies-2021-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-2021-urban-forest/) | API geometry |
| [tree-canopies-public-realm-2018-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-canopies-public-realm-2018-urban-forest/) | API geometry |
| [tree-planting-zone-schedules-with-years-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/tree-planting-zone-schedules-with-years-urban-forest/) | API geometry |
| [trees-with-species-and-dimensions-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/trees-with-species-and-dimensions-urban-forest/) | API geometry |
| [venues-for-event-bookings](https://data.melbourne.vic.gov.au/explore/dataset/venues-for-event-bookings/) | API geometry |
| [water-flow-routes-over-land-urban-forest](https://data.melbourne.vic.gov.au/explore/dataset/water-flow-routes-over-land-urban-forest/) | API geometry |
| [wildlife-sightings-bioblitz-2014](https://data.melbourne.vic.gov.au/explore/dataset/wildlife-sightings-bioblitz-2014/) | API geometry |
