"""Prepare the metro map's GeoJSON snapshots from public publisher downloads."""

import csv
import gzip
import io
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen


BOUNDS = (144.30, -38.55, 146.15, -37.25)
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "dist" / "attachments" / "metro"
TRANSPORT_STOPS = ROOT / "shared" / "transport-stops.json.gz"
VICMAP = "https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services"
SCHOOLS = "https://content.vic.gov.au/DE-School-Locations%20-2026"
TRANSPORT = "https://opendata.transport.vic.gov.au/api/3/action/package_show?id=public-transport-lines-and-stops"
PLAYGROUNDS = "https://data.gov.au/data/dataset/94aacccb-f3f0-42fa-be76-874b6b6908ca/resource/8f171ba6-9582-41b9-bdef-a7d2262c3507/download/wyndham-city-playgrounds.json"


def download(url, params=None):
    if params:
        url += "?" + urlencode(params)
    with urlopen(url, timeout=50) as response:
        return response.read()


def json_request(url, params=None):
    content = json.loads(download(url, params))
    if content.get("error"):
        raise ValueError(f"{url}: {content['error']}")
    return content


def arcgis_features(service, fields, where="1=1", tolerance=0.00004):
    options = dict(geometry=",".join(map(str, BOUNDS)), geometryType="esriGeometryEnvelope",
                   inSR=4326, spatialRel="esriSpatialRelIntersects", where=where)
    url = f"{VICMAP}/{service}/query"
    listing = json_request(url, {**options, "f": "json", "returnIdsOnly": "true"})
    ids = sorted(listing["objectIds"])
    id_field = listing["objectIdFieldName"]

    def get_page(page):
        response = json_request(url, dict(f="geojson", objectIds=",".join(map(str, page)), outSR=4326,
                                         outFields=f"{id_field},{fields}", geometryPrecision=6,
                                         maxAllowableOffset=tolerance))
        features = response["features"]
        if {feature["properties"][id_field] for feature in features} != set(page):
            raise ValueError(f"Incomplete geometry page from {service}")
        return features

    with ThreadPoolExecutor(max_workers=4) as pool:
        pages = pool.map(get_page, (ids[i:i + 200] for i in range(0, len(ids), 200)))
        return [feature for page in pages for feature in page if feature["geometry"]]


def place(geometry, **properties):
    return {"type": "Feature", "geometry": geometry,
            "properties": {key: value for key, value in properties.items() if value is not None and value != ""}}


def in_region(coordinates):
    lng, lat = coordinates[:2]
    return BOUNDS[0] <= lng <= BOUNDS[2] and BOUNDS[1] <= lat <= BOUNDS[3]


def localities():
    features = arcgis_features("Vicmap_Admin/FeatureServer/12", "name", where="state='VIC'")
    return sorted((place(feature["geometry"], name=feature["properties"]["name"].title())
                   for feature in features if feature["properties"]["name"]), key=lambda feature: feature["properties"]["name"])


def parks():
    features = arcgis_features("Vicmap_Features_of_Interest/FeatureServer/3", "name,feature_subtype",
                               where="feature_type='reserve' AND name IS NOT NULL", tolerance=0.00002)
    return [place(feature["geometry"], name=props["name"], category=props["feature_subtype"])
            for feature in features if (props := feature["properties"])["name"]]


def schools():
    rows = csv.DictReader(io.StringIO(download(SCHOOLS).decode("cp1252")))
    features = []
    for row in rows:
        if row["School_Status"] != "O" or not row["X"] or not row["Y"]:
            continue
        coordinates = [round(float(row["X"]), 6), round(float(row["Y"]), 6)]
        if in_region(coordinates):
            features.append(place({"type": "Point", "coordinates": coordinates}, name=row["School_Name"],
                                  sector=row["Education_Sector"], category=row["School_Type"],
                                  address=row["Address_Line_1"], suburb=row["Address_Town"]))
    return features


def transport():
    resources = json_request(TRANSPORT)["result"]["resources"]
    source = next(resource["url"] for resource in resources if resource["name"] == "Public Transport Stops")
    features = json_request(source)["features"]
    return [place({"type": "Point", "coordinates": [round(value, 6) for value in coords[:2]]},
                  name=props["STOP_NAME"], mode=props["MODE"].title(), stop_id=props["STOP_ID"])
            for feature in features if feature["geometry"] and in_region(coords := feature["geometry"]["coordinates"])
            and (props := feature["properties"])["MODE"] in {"METRO BUS", "METRO TRAM", "METRO TRAIN"}]


def playgrounds():
    features = json_request(PLAYGROUNDS)["features"]
    return [place(feature["geometry"], name=props["Description"], classification=props["Classification"],
                  surface=props["Surface"], fenced=props["Fenced"], location_type=props["Location"])
            for feature in features if feature["geometry"] and (props := feature["properties"])]


def write_snapshot(name, features):
    data = json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":"), ensure_ascii=False)
    path = TRANSPORT_STOPS if name == "transport" else OUTPUT / f"{name}.json.gz"
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(gzip.compress(data.encode(), mtime=0))
    temporary.replace(path)
    print(f"{name}: {len(features):,} features · {path.stat().st_size:,} bytes")


def main():
    sources = {"suburbs": localities, "parks": parks, "schools": schools,
               "transport": transport, "wyndham-playgrounds": playgrounds}
    with ThreadPoolExecutor(max_workers=len(sources)) as pool:
        prepared = dict(zip(sources, pool.map(lambda load: load(), sources.values())))
    if not all(prepared.values()):
        raise ValueError("A source did not provide any usable features")
    for name, features in prepared.items():
        write_snapshot(name, features)


if __name__ == "__main__":
    main()
