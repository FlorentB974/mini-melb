"""Prepare local map assets from City of Melbourne CC BY attachments.

Run with Python and pyshp, pyproj, rasterio and Pillow installed.
"""

from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile
import json
import math

from pyproj import Transformer
import shapefile
import numpy as np
from PIL import Image, PngImagePlugin
from rasterio.features import geometry_mask
from rasterio.io import MemoryFile
from rasterio.transform import array_bounds
from rasterio.warp import Resampling, calculate_default_transform, reproject, transform_geom

OUTPUT = Path(__file__).resolve().parents[1] / 'dist' / 'attachments'
ORIGIN = 'https://data.melbourne.vic.gov.au/api/datasets/1.0'
GARDENS = 'renewals-for-nature-city-of-melbourne-garden-bed-inventory-2024'
ROOFTOPS = 'rooftops-with-environmental-retrofitting-opportunities-rooftop-project'


def download(dataset, attachment):
    url = f'{ORIGIN}/{dataset}/attachments/{attachment}/'
    request = Request(url, headers={'User-Agent': 'mini-melb local attachment preparation'})
    with urlopen(request, timeout=30) as response:
        return response.read()


def save(name, features):
    OUTPUT.mkdir(exist_ok=True)
    (OUTPUT / f'{name}.geojson').write_text(
        json.dumps({'type': 'FeatureCollection', 'features': features}, ensure_ascii=False, separators=(',', ':'), default=str) + '\n',
        encoding='utf-8',
    )
    print(name, len(features))


def gardens():
    with ZipFile(BytesIO(download(GARDENS, 'shrubbed_zip'))) as archive:
        files = {Path(name).suffix.lower(): name for name in archive.namelist() if name.lower().endswith(('.shp', '.shx', '.dbf'))}
        reader = shapefile.Reader(**{ext[1:]: BytesIO(archive.read(name)) for ext, name in files.items()})
    convert = Transformer.from_crs('EPSG:7855', 'EPSG:4326', always_xy=True)

    def project(coords):
        if coords and isinstance(coords[0], (int, float)):
            x, y = convert.transform(*coords[:2])
            if not math.isfinite(x) or not math.isfinite(y):
                raise ValueError('Invalid garden geometry')
            return [round(x, 7), round(y, 7)]
        return [project(child) for child in coords]

    features = []
    for row in reader.iterShapeRecords():
        geometry = row.shape.__geo_interface__
        geometry['coordinates'] = project(geometry['coordinates'])
        properties = {key.lower(): value for key, value in row.record.as_dict().items()}
        features.append({'type': 'Feature', 'geometry': geometry, 'properties': properties})
    save('garden-beds', features)


def footprints(dataset, attachment, name):
    kml = ElementTree.fromstring(download(dataset, attachment))
    features = []
    xmlns = {'k': 'http://www.opengis.net/kml/2.2'}
    for item in kml.findall('.//k:Placemark', xmlns):
        polygons = []
        for polygon in item.findall('.//k:Polygon', xmlns):
            rings = []
            for ring in polygon.findall('.//k:LinearRing/k:coordinates', xmlns):
                rings.append([list(map(float, pair.split(',')[:2])) for pair in ring.text.split()])
            if rings:
                polygons.append(rings)
        if polygons:
            geometry = {'type': 'Polygon', 'coordinates': polygons[0]} if len(polygons) == 1 else {'type': 'MultiPolygon', 'coordinates': polygons}
            features.append({'type': 'Feature', 'geometry': geometry, 'properties': {'name': item.findtext('k:name', name, xmlns)}})
    save(name, features)


def render_raster(dataset, attachment, raster, name):
    crs = 'EPSG:3857'
    with MemoryFile(raster) as file, file.open() as source:
        _, natural_width, natural_height = calculate_default_transform(source.crs, crs, source.width, source.height, *source.bounds)
        ratio = min(1, 1400 / max(natural_width, natural_height))
        affine, width, height = calculate_default_transform(source.crs, crs, source.width, source.height, *source.bounds,
                                                              dst_width=round(natural_width * ratio), dst_height=round(natural_height * ratio))
        bands = np.zeros((source.count, height, width), dtype=np.float64)
        for index in range(source.count):
            reproject(source.read(index + 1), bands[index], src_transform=source.transform, src_crs=source.crs,
                      src_nodata=source.nodata, dst_transform=affine, dst_crs=crs, dst_nodata=np.nan, resampling=Resampling.nearest)

    boundary = json.loads((OUTPUT.parent / 'municipal-boundary.geojson').read_text())
    scope = geometry_mask([transform_geom('EPSG:4326', crs, feature['geometry']) for feature in boundary['features']],
                          out_shape=(height, width), transform=affine, invert=True)
    valid = scope & np.isfinite(bands).all(axis=0)
    rgb = np.zeros((height, width, 3), dtype=np.uint8)
    if bands.shape[0] >= 3:
        valid &= np.any(bands[:3] != 0, axis=0)
        rgb[valid] = bands[:3, valid].T.astype(np.uint8)
    else:
        values = bands[0, valid]
        if values.size:
            low, high = np.percentile(values, [2, 98])
            level = np.clip((values - low) / (high - low), 0, 1) if high > low else np.full(values.shape, .78)
            for column, ramps in enumerate(((89, 248, 255), (124, 88, 226), (203, 146, 149))):
                rgb[:, :, column][valid] = np.interp(level, [0, .5, 1], ramps)
    image = np.dstack((rgb, valid.astype(np.uint8) * 255))
    info = PngImagePlugin.PngInfo()
    url = f'{ORIGIN}/{dataset}/attachments/{attachment}/'
    info.add_text('Source', url)
    info.add_text('License', 'CC BY 4.0, City of Melbourne. Reprojected, cropped and resized for display.')
    info.add_text('impeccable:prompt', f'Source: {url} (City of Melbourne, CC BY 4.0). Reprojected, cropped and resized.')
    OUTPUT.mkdir(exist_ok=True)
    Image.fromarray(image).save(OUTPUT / f'{name}.png', pnginfo=info, optimize=True)
    west, south, east, north = array_bounds(height, width, affine)
    convert = Transformer.from_crs(crs, 'EPSG:4326', always_xy=True)
    coordinates = [convert.transform(x, y) for x, y in ((west, north), (east, north), (east, south), (west, south))]
    (OUTPUT / f'{name}.json').write_text(json.dumps({'file': f'{name}.png', 'coordinates': coordinates}) + '\n')
    print(name, width, height, int(np.count_nonzero(valid)))


def rasters(dataset, attachment, names):
    with ZipFile(BytesIO(download(dataset, attachment))) as archive:
        for file in archive.namelist():
            if Path(file).stem in names and Path(file).suffix.lower() in ('.tiff', '.tif'):
                render_raster(dataset, attachment, archive.read(file), names[Path(file).stem])


if __name__ == '__main__':
    with ThreadPoolExecutor() as pool:
        tasks = [
            pool.submit(gardens),
            pool.submit(footprints, 'digital-surface-model', 'dsm_tile_index_kml', 'surface-model-tiles'),
            pool.submit(rasters, 'thermal-image-2012', 'geotiff_1_zip', {'Thermal': 'thermal-west'}),
            pool.submit(rasters, 'thermal-image-2012', 'geotiff_2_zip', {'Thermal2': 'thermal-east'}),
            pool.submit(rasters, ROOFTOPS, 'the_rooftop_project_raw_geotiffs_zip', {
                'Solar': 'roof-solar', 'CoolRoof': 'roof-cool', 'GreenRoofExtensive': 'roof-extensive', 'GreenRoofIntensive': 'roof-intensive',
            }),
        ]
        for task in tasks:
            task.result()
