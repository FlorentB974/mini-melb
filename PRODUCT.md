# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated. Use MapLibre GL JS for map rendering. Choose the rest of the stack around the City API and layer delivery requirements.

## Users

Residents and visitors exploring the City of Melbourne and surrounding suburbs.

## Product Purpose

Explore Melbourne and its suburbs through Mini Melb. The map brings together City datasets, metro layers and public traffic cameras.

## Capabilities and Constraints

- City datasets cover the City of Melbourne council area. Metro layers add suburb boundaries, parks and reserves, schools, and public transport stops. Wyndham playgrounds cover that municipality.
- Visitors can inspect source details when they select a map feature.
- Include all reusable City datasets that can be reliably mapped inside the council area, including sources joined through verified identifiers. Show the period covered for historical layers.
- Show observation times for recent readings and flag stale data. Report parking availability as unknown when sensor readings are stale.
- Prioritise live data and show heat maps where the source supports a meaningful activity or density measure.
- Run the website locally from this workspace. The City API supplies current dataset content.

## Brand Commitments

Grand Theft Auto VI is the visual reference. The site uses original cartography of Melbourne.

## Evidence on Hand

[`datasets.csv`](datasets.csv) lists 240 City of Melbourne Open Data catalog entries. As of 29 November 2026, the [City API catalog](https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets?limit=1) also reports 240 entries.
