---
name: mini-melb
description: A street atlas for exploring City of Melbourne open data.
colors:
  coral: "#ff928a"
  peach: "#ffcb9e"
  cyan: "#86e4e2"
  focus: "#ffe7af"
  ink: "#17132a"
  panel: "#211a36"
  raised: "#332548"
  line: "#503b61"
  muted: "#cdb9d7"
  text: "#fff0e8"
  cartographic-ground: "#30243f"
  river: "#16394f"
  park: "#345553"
  local-street: "#a98492"
  arterial: "#e5a28b"
typography:
  wordmark:
    fontFamily: "Barlow Condensed, system-ui, sans-serif"
    fontSize: "clamp(2.15rem, 4vw, 3.42rem)"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-.02em"
  panel-title:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1.45rem"
    fontWeight: 820
    lineHeight: 1.15
    letterSpacing: "-.03em"
  detail-copy:
    fontFamily: "system-ui, sans-serif"
    fontSize: ".88rem"
    lineHeight: 1.55
  filter-label:
    fontFamily: "system-ui, sans-serif"
    fontSize: ".85rem"
    fontWeight: 680
rounded:
  segment: "5px"
  heat-button: "6px"
  control: "8px"
  panel: "14px"
spacing:
  inset: "16px"
  desktop-edge: "20px"
  mobile-edge: "10px"
components:
  map-control:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.peach}"
    rounded: "{rounded.control}"
    size: "42px"
  layer-search:
    backgroundColor: "#141126"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    height: "45px"
    padding: "0 12px"
  layer-filter-selected:
    backgroundColor: "#4c2d47"
    textColor: "#ffddd0"
    typography: "{typography.filter-label}"
    rounded: "{rounded.segment}"
    height: "34px"
  heat-button-active:
    backgroundColor: "#4b2a4c"
    textColor: "#ffd3bd"
    rounded: "{rounded.heat-button}"
    height: "30px"
    padding: "4px"
  detail-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    width: "370px"
  heat-legend:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "10px 13px"
---

# Design System: Mini Melb

## Overview

**Creative North Star: "Melbourne at dusk"**

The map is the interface. Violet blocks, deep water and peach arterials give Melbourne’s own streets the dusk palette and strong contrast of the GTA VI reference. The panels carry the map’s ink tones to the edges of the screen and keep the Yarra and central city visible.

**Key Characteristics**

- The city fills the viewport and remains visible during exploration.
- The condensed italic wordmark gives way to plain, compact interface type.
- Topic accents connect the layer list, map features and inspection panel.

## Colors

### Primary

Coral carries the second half of the wordmark. Peach marks source links, map controls and featured readings. Cyan marks a live connection. A pale gold outline identifies keyboard focus.

### Secondary

Muted violets anchor the ground and building blocks. Deep blue water and dark teal parks make the Yarra and open space legible. Dusty rose streets sit below brighter peach arterials in the road hierarchy. The heat scale moves from cyan through violet and pink to pale yellow.

### Neutral

Ink, panel plum and raised plum provide successively lighter surfaces. Quiet violet borders define controls and rows. Pale text carries names and values, with muted lilac for supporting facts and timestamps.

**The Topic Color Rule.** Reuse a layer’s topic color in its switch, map marks and detail accent.

## Typography

Use the locally bundled Barlow Condensed at weight 800 italic for Mini Melb. System UI handles panel headings, controls and data. Map labels use Noto Sans, with pale uppercase district names and smaller street names aligned to the road. Use tabular numerals for timestamps, counts and fact values.

## Layout

The map spans the viewport beneath a 78px desktop masthead. The layer browser is up to 359px wide at the left edge. Map controls sit at the right, with the detail panel and heat legend sharing the lower right as space permits. The layer list and detail body scroll inside their panels.

At 760px and below, the masthead is 63px tall and both panels use 10px side insets. The layer sheet reaches up to 48dvh and the detail sheet up to 57dvh, subject to their maximum heights. Keep the map controls above the sheets.

## Elevation & Depth

Thin borders and a single diffuse shadow lift opaque panels over fine street lines. The detail panel uses a topic-colored top edge and arrives with a short 8px rise and fade. Reduced motion collapses that transition.

## Shapes

Rounded rectangular controls and panels carry the interface. Small topic diamonds distinguish dataset groups from circular map points and switch thumbs. Arterial and street lines use round joins and caps.

## Components

- **Map controls.** Use compact dark buttons with peach icon strokes, a raised plum hover and a pale focus outline.
- **Layer search and filters.** Inset the search on dark ink with a peach focus border. Give the selected filter a warm plum fill and keep its label legible.
- **Layer rows.** Group layers under collapsible topics. Give the layer name, on-map switch and optional Heat button their own controls. Environmental sensor feeds use a single switch beside the metric name.
- **Feature details.** Put the title and topic first, then values, source dates and links. Use a two-column fact list with wrapping values and a scrollable body.
- **Live overlays.** Open the feed browser from the masthead. Put a source status dot beside each feed name. The dot opens the observation time and cadence on hover, focus or tap. A teal overlay for environmental readings can run alongside one heat map in either map view. Environmental readings appear as clickable badges. Give each overlay its own low-to-high scale, measure and source freshness. Using an overlay control on a phone closes the feed browser so the map is visible.
- **3D view.** Keep the street map visible beneath violet walls and rose roofs. The 3D control shows or hides City buildings. Building details show the capture date and source links.

## Do's and Don'ts

- Do reserve the strongest map colors for the road hierarchy, active data and the heat scale.
- Do pair live or delayed color cues with a readable status or timestamp.
- Don't duplicate the heat legend in the feature detail panel.
