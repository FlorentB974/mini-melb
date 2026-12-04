"""Find existing City survey geometry and match supplementary heights by footprint overlap."""

import argparse
import gzip
import json
import sqlite3
from contextlib import ExitStack
from pathlib import Path
from zipfile import ZipFile

import mapbox_vector_tile
import numpy as np
import shapefile
import shapely
from pmtiles.reader import MmapSource, Reader, all_tiles
from shapely.geometry import Polygon, shape


CITY_TILES = Path(__file__).resolve().parent.parent / 'dist/attachments/buildings'


def city_footprints():
    manifest = json.loads((CITY_TILES / 'manifest.json').read_text())
    records = []
    for tile in manifest['tiles']:
        with gzip.open(CITY_TILES / tile['file']) as stream:
            for key, _, _, base, top, parts in json.load(stream):
                for part in parts:
                    rings = [[(x / 1e6, y / 1e6) for x, y in ring] for ring in part]
                    records.append((key, base, top, Polygon(rings[0], rings[1:])))
    return records


def modelled_heights(paths, bounds):
    geometries, heights = [], []
    for path in paths:
        with ExitStack() as files:
            archive = files.enter_context(ZipFile(path))
            fields = {ext: files.enter_context(archive.open(next(name for name in archive.namelist() if name.endswith(f'.{ext}'))))
                      for ext in ('shp', 'shx', 'dbf')}
            source = files.enter_context(shapefile.Reader(**fields))
            for record in source.iterShapeRecords(fields=['Height'], bbox=bounds):
                height = record.record['Height']
                if height and height > 0:
                    geometries.append(shape(record.shape.__geo_interface__))
                    heights.append(height)
        print(f'Indexed estimates through {path.name}: {len(heights):,}', flush=True)
    return shapely.STRtree(shapely.make_valid(geometries)), np.asarray(heights)


def world_polygon(geometry, zoom, x, y, extent):
    def world(positions):
        tile_positions = (positions / extent + [x, y]) / (2 ** zoom)
        lon = tile_positions[:, 0] * 360 - 180
        lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * tile_positions[:, 1]))))
        return np.column_stack((lon, lat))

    return shapely.make_valid(shapely.transform(geometry, world))


def overlaps(tree, targets, ratio):
    left, right = tree.query(targets, predicate='intersects')
    if not len(left):
        return []
    nearby = tree.geometries[right]
    overlap = shapely.area(shapely.intersection(targets[left], nearby))
    total = shapely.area(targets[left])
    if ratio == 'union':
        total = total + shapely.area(nearby) - overlap
    scores = np.divide(overlap, total, out=np.zeros_like(overlap), where=total > 0)
    return zip(left.tolist(), right.tolist(), scores.tolist())


def recent_developments(model_path, monitor_path, output, city_records):
    monitored = {row['development_key']: row for row in json.loads(monitor_path.read_text())
                 if row['status'] == 'COMPLETED' and int(row['year_completed']) >= 2024}
    projects = {}
    for feature in json.loads(model_path.read_text())['features']:
        p = feature['properties']
        project = monitored.get(p['dev_key'])
        if project is None:
            continue
        top = round(p['bldhgt_ahd'] - p['base_ahd'], 1)
        if 0 < top < 450:
            geometry = shapely.make_valid(shape(feature['geometry']))
            if geometry.area:
                projects.setdefault(p['dev_key'], []).append((feature['geometry'], geometry, p, project, top))

    surveyed = shapely.STRtree(shapely.make_valid([row[3] for row in city_records]))
    features, replacement, displaced = [], [], set()
    for tiers in projects.values():
        # Keep the measured survey if its tallest overlapping tier already depicts the development.
        tallest = max(tiers, key=lambda item: item[4])
        if any(share >= .55 and city_records[i][2] >= tallest[4] * .82
               for _, i, share in overlaps(surveyed, np.asarray([tallest[1]]), 'footprint')):
            continue
        mass = shapely.union_all([geometry for _, geometry, _, _, _ in tiers])
        for i in surveyed.query(mass, predicate='intersects'):
            key, base, top, _ = city_records[i]
            existing = surveyed.geometries[i]
            if existing.area and mass.intersection(existing).area >= existing.area * .65 and top <= tallest[4] * 1.05:
                displaced.add((key, base, top))
        for raw, geometry, p, project, top in tiers:
            podium = max((height for _, lower, data, _, height in tiers if data['shape_type'] == 'podium'
                          and height < top and lower.intersection(geometry).area >= geometry.area * .6), default=0)
            features.append({'type': 'Feature', 'geometry': raw, 'properties': {
                'base': podium, 'top': top, 'method': 'Indicative development model', 'name': project['street_address'],
                'completion_year': int(project['year_completed']), 'development_key': project['development_key'],
            }})
            replacement.append(geometry)
    with gzip.open(output, 'wt') as stream:
        json.dump({'features': features, 'displaced': sorted(displaced)}, stream, separators=(',', ':'))
    print(f'{len(features)} completed development tiers and {len(displaced)} older survey tiers superseded', flush=True)
    return shapely.STRtree([*surveyed.geometries, *replacement])


def match_tile(tile, z, x, y, city, estimates, heights, seen):
    ids, polygons, needs_height = [], [], []
    tile_polygon = world_polygon(Polygon([(-.2, -.2), (1.2, -.2), (1.2, 1.2), (-.2, 1.2)]), z, x, y, 1)
    near_city = len(city.query(tile_polygon)) > 0
    for name in ('building', 'building_part'):
        layer = tile.get(name)
        if layer is None:
            continue
        for feature in layer['features']:
            p = feature['properties']
            key = p.get('id')
            wants_estimate = name == 'building' and not ((p.get('height') or 0) > 0 or (p.get('num_floors') or 0) > 0)
            if not near_city and not wants_estimate:
                continue
            if not key or key in seen or p.get('is_underground') or (name == 'building' and p.get('has_parts')):
                continue
            geometry = shape(feature['geometry'])
            west, north, east, south = geometry.bounds
            size = layer['extent']
            if not (0 <= (west + east) / 2 < size and 0 <= (north + south) / 2 < size):
                continue
            seen.add(key)
            ids.append(key)
            polygons.append(world_polygon(geometry, z, x, y, size))
            needs_height.append(wants_estimate)
    targets = np.asarray(polygons, dtype=object)
    represented = {i for i, _, overlap in overlaps(city, targets, 'footprint') if overlap >= .6} if near_city else set()
    missing = [i for i, needs in enumerate(needs_height) if needs and i not in represented]
    scores = {}
    for i, j, score in overlaps(estimates, targets[missing], 'union'):
        if score >= .6:
            scores.setdefault(missing[i], []).append((score, j))
    for i in represented:
        yield ids[i], 1, None
    for i, candidates in scores.items():
        candidates.sort(reverse=True)
        best, j = candidates[0]
        if len(candidates) == 1 or best - candidates[1][0] >= .1:
            yield ids[i], 0, heights[j]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('overture', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--development-model', required=True, type=Path)
    parser.add_argument('--development-monitor', required=True, type=Path)
    parser.add_argument('--recent-output', required=True, type=Path)
    parser.add_argument('glo', nargs='+', type=Path)
    args = parser.parse_args()
    city = recent_developments(args.development_model, args.development_monitor, args.recent_output, city_footprints())
    with args.overture.open('rb') as source, sqlite3.connect(args.output) as db:
        archive = MmapSource(source)
        header = Reader(archive).header()
        bounds = [header[f'{key}_e7'] / 1e7 for key in ('min_lon', 'min_lat', 'max_lon', 'max_lat')]
        estimates, heights = modelled_heights(args.glo, bounds)
        db.execute('CREATE TABLE matches (id TEXT PRIMARY KEY, omit INTEGER NOT NULL, height REAL)')
        seen = set()
        for index, ((z, x, y), data) in enumerate(all_tiles(archive), start=1):
            tile = mapbox_vector_tile.decode(gzip.decompress(data), default_options={'y_coord_down': True})
            db.executemany('INSERT INTO matches VALUES (?, ?, ?)', match_tile(tile, z, x, y, city, estimates, heights, seen))
            if index % 500 == 0:
                print(f'Matched through tile {index:,}', flush=True)
        for omit, count in db.execute('SELECT omit, COUNT(*) FROM matches GROUP BY omit'):
            print(f'{count:,} {"City survey overlaps" if omit else "3D-GloBFP height matches"}')


if __name__ == '__main__':
    main()
