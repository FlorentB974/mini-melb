"""Build the two display PNGs for the shared Melbourne CBD pilot window.

Requires numpy, Pillow, pyproj and rasterio. The aerial uses 16 cached City
tiles. The DSM reads one GeoTIFF member by HTTP Range, or a local copy of the
same member with --dsm-tif. Run from any directory.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO, RawIOBase
import json
from math import ceil, cos, floor, radians
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import ZipFile

import numpy as np
from PIL import Image, PngImagePlugin
from pyproj import Transformer
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject

OUTPUT = Path(__file__).resolve().parents[1] / 'dist' / 'attachments'
CATALOG = 'https://data.melbourne.vic.gov.au/explore/dataset'
AERIAL_SERVICE = 'https://tiles.arcgis.com/tiles/KGdHCCUjGBpOPPac/arcgis/rest/services/Imagery_2018/MapServer'
DSM_ARCHIVE = 'https://s3-ap-southeast-2.amazonaws.com/gis-opendata-com/2018-DSM/CoM_DSM_2018.zip'
DSM_MEMBER = 'COM_E7.tif'
LICENSE = 'https://creativecommons.org/licenses/by/4.0/'
ATTRIBUTION = 'City of Melbourne · CC BY 4.0'
SCOPE = 'Flinders Street Station, Federation Square and nearby CBD blocks'
WINDOW = (144.9655, -37.8190, 144.9730, -37.8140)
CRS = 'EPSG:3857'
LEVEL = 17
MIB = 1024 ** 2


class RangeReader(RawIOBase):
    def __init__(self, url, budget):
        self.url = url
        self.budget = budget
        self.downloaded = 0
        self.position = 0
        self.length = None
        self.etag = None
        self.read(1)

    def tell(self):
        return self.position

    def seek(self, offset, whence=0):
        start = (0, self.position, self.length)[whence]
        if start + offset < 0:
            raise ValueError('Cannot seek before the start of the archive')
        self.position = start + offset
        return self.position

    def seekable(self):
        return True

    def readable(self):
        return True

    def read(self, size=-1):
        if self.length is not None:
            remaining = max(0, self.length - self.position)
            size = remaining if size < 0 else min(size, remaining)
        if size == 0:
            return b''
        if self.downloaded + size > self.budget:
            raise OSError('DSM HTTP transfer budget exceeded')

        last = self.position + size - 1
        headers = {'Range': f'bytes={self.position}-{last}'}
        if self.etag:
            headers['If-Match'] = self.etag
        with urlopen(Request(self.url, headers=headers), timeout=60) as response:
            match = re.fullmatch(fr'bytes {self.position}-{last}/(\d+)', response.headers.get('Content-Range', ''))
            if response.status != 206 or match is None:
                raise OSError('Server did not return the requested range')
            length = int(match[1])
            etag = response.headers.get('ETag')
            if self.length is not None and (length != self.length or etag != self.etag):
                raise OSError('DSM archive changed during transfer')
            data = response.read(size + 1)
        if len(data) != size:
            raise OSError('Unexpected range response size')
        self.length = length
        self.etag = etag
        self.position += size
        self.downloaded += size
        return data


def extract_dsm(destination):
    with RangeReader(DSM_ARCHIVE, 360 * MIB) as remote, ZipFile(remote) as archive:
        info = archive.getinfo(DSM_MEMBER)
        if info.file_size > 400 * MIB:
            raise ValueError('DSM archive member exceeds the unpacked size limit')
        with archive.open(info) as source, destination.open('wb') as target:
            shutil.copyfileobj(source, target, 16 * MIB)
        print(f'DSM archive transfer: {remote.downloaded:,} bytes')


def download_small(url, limit):
    with urlopen(url, timeout=30) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise OSError(f'Response exceeds {limit} bytes for {url}')
    return data


def aerial_window():
    service = json.loads(download_small(AERIAL_SERVICE + '?f=json', MIB))
    tile = service['tileInfo']
    if tile['spatialReference']['latestWkid'] != 3857 or tile['rows'] != tile['cols']:
        raise ValueError('Unexpected City aerial tile grid')
    origin_x, origin_y = tile['origin']['x'], tile['origin']['y']
    step = next(lod['resolution'] for lod in tile['lods'] if lod['level'] == LEVEL)
    size = tile['rows']
    to_mercator = Transformer.from_crs(4326, CRS, always_xy=True)
    west, south = to_mercator.transform(*WINDOW[:2])
    east, north = to_mercator.transform(*WINDOW[2:])
    left, right = floor((west - origin_x) / step), ceil((east - origin_x) / step)
    top, bottom = floor((origin_y - north) / step), ceil((origin_y - south) / step)
    columns = range(left // size, (right - 1) // size + 1)
    rows = range(top // size, (bottom - 1) // size + 1)
    tile_indices = [(row, column) for row in rows for column in columns]
    if len(tile_indices) > 16:
        raise ValueError('Aerial tile count exceeds the pilot limit')

    def fetch_tile(index):
        row, column = index
        data = download_small(f'{AERIAL_SERVICE}/tile/{LEVEL}/{row}/{column}', 512 * 1024)
        with Image.open(BytesIO(data)) as raw:
            if raw.size != (size, size):
                raise ValueError(f'Unexpected aerial tile dimensions at {index}')
            return raw.convert('RGBA')

    mosaic = Image.new('RGBA', (len(columns) * size, len(rows) * size))
    with ThreadPoolExecutor(max_workers=4) as pool:
        for (row, column), image in zip(tile_indices, pool.map(fetch_tile, tile_indices)):
            mosaic.paste(image, ((column - columns.start) * size, (row - rows.start) * size))
    offset_x, offset_y = columns.start * size, rows.start * size
    image = mosaic.crop((left - offset_x, top - offset_y, right - offset_x, bottom - offset_y))
    if image.getchannel('A').getextrema() != (255, 255):
        raise ValueError('Aerial window contains transparent pixels')
    transform = from_origin(origin_x + left * step, origin_y - top * step, step, step)
    bounds = (transform.c, origin_y - bottom * step, origin_x + right * step, transform.f)
    return image.convert('RGB'), transform, bounds, tile_indices


def dsm_window(path, size, transform, latitude):
    width, height = size
    elevations = np.full((height, width), np.nan, dtype=np.float32)
    with rasterio.open(path) as dsm:
        if dsm.count != 1 or dsm.crs is None or dsm.transform.is_identity:
            raise ValueError('Expected a georeferenced single-band City DSM GeoTIFF')
        reproject(rasterio.band(dsm, 1), elevations, dst_transform=transform,
                  dst_crs=CRS, dst_nodata=np.nan, resampling=Resampling.average)
        source_crs = dsm.crs.to_string()
    if not np.isfinite(elevations).all():
        raise ValueError('DSM window contains missing elevation pixels')

    # A northwest light source, with vertical and horizontal distances in metres.
    pixel_metres = transform.a * cos(radians(latitude))
    south, east = np.gradient(elevations, pixel_metres)
    light = (1 + (east + south) / np.sqrt(2)) / np.sqrt(2 * (1 + east**2 + south**2))
    shade = .52 + .48 * np.clip(light, 0, 1)
    heights = [0, 12, 35, 90, 180]
    colors = [(49, 103, 131), (106, 168, 155), (216, 195, 145), (243, 210, 153), (255, 240, 216)]
    rgb = np.stack([np.interp(elevations, heights, band) * shade for band in zip(*colors)], axis=-1)
    return Image.fromarray(rgb.astype(np.uint8)), source_crs


def layer(layer_id, dataset_id, title, image, coordinates, description, changes, opacity, **provenance):
    source_url = f'{CATALOG}/{dataset_id}/information/'
    filename = f'{layer_id}-2018-cbd.png'
    info = PngImagePlugin.PngInfo()
    info.add_text('Source', source_url)
    info.add_itxt('Attribution', ATTRIBUTION)
    info.add_text('License', LICENSE)
    info.add_text('Changes', changes)
    provenance = f'Source: {source_url}. City of Melbourne, CC BY 4.0. {changes}'
    info.add_text('impeccable:prompt', provenance.replace('’', "'"))
    print(f'{filename}: {image.width} × {image.height}')
    image.save(OUTPUT / filename, pnginfo=info, optimize=True)
    return {
        'id': layer_id, 'datasetId': dataset_id, 'title': title, 'image': filename,
        'coordinates': coordinates, 'bounds': [coordinates[3], coordinates[1]],
        'captureDate': '2018-05', 'scope': SCOPE, 'attribution': ATTRIBUTION,
        'sourceUrl': source_url, 'licenseUrl': LICENSE, 'description': description,
        'opacity': opacity, 'displayCrs': CRS, 'pixelWidth': image.width,
        'pixelHeight': image.height, 'changes': changes, **provenance,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dsm-tif', type=Path, help=f'Use a local copy of {DSM_MEMBER}')
    args = parser.parse_args()
    aerial, transform, bounds, indices = aerial_window()
    west, south, east, north = bounds
    to_wgs84 = Transformer.from_crs(CRS, 4326, always_xy=True)
    coordinates = [to_wgs84.transform(x, y) for x, y in ((west, north), (east, north), (east, south), (west, south))]

    with TemporaryDirectory(prefix='melb-raster-pilots-') as directory:
        dsm_path = args.dsm_tif or Path(directory) / DSM_MEMBER
        if args.dsm_tif is None:
            extract_dsm(dsm_path)
        dsm, source_crs = dsm_window(dsm_path, aerial.size, transform, (WINDOW[1] + WINDOW[3]) / 2)

    layers = [
        layer('pilot-aerial', '2018-aerial-imagery-true-ortho', '2018 aerial imagery pilot',
              aerial, coordinates, 'Historical true-colour orthophotography captured in May 2018.',
              'Mosaicked and cropped from the City’s Web Mercator tile cache.', .88,
              imageryServiceUrl=AERIAL_SERVICE, tileLevel=LEVEL, sourceTiles=indices),
        layer('pilot-dsm', 'digital-surface-model', '2018 surface elevation pilot',
              dsm, coordinates, 'Shaded relief of roofs, vegetation and ground. Blue-green shows lower elevations and tan shows higher surfaces. The source measures elevation in metres relative to the Australian Height Datum (AHD).',
              'Reprojected, averaged to the pilot grid, cropped and rendered with elevation tint and hillshade.', .88,
              archiveUrl=DSM_ARCHIVE, archiveMember=DSM_MEMBER, sourceCrs=source_crs,
              elevationUnits='metres AHD'),
    ]
    (OUTPUT / 'city-raster-pilots.json').write_text(
        json.dumps({'version': 1, 'layers': layers}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8',
    )


if __name__ == '__main__':
    main()
