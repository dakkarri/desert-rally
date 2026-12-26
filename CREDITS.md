# Credits

## 3D car model — “Rally Car”

- **Licence:** CC0 1.0 Universal (public domain dedication) — https://creativecommons.org/publicdomain/zero/1.0/
- **Source:** https://tevy.dev/models/rally-car (tevy.dev, free browser-sized glTF assets)
- **File used:** https://tevy.dev/models/rally-car/v1/lod1.glb (LOD1: 16,166 triangles)
- **Attribution required:** none. CC0 asks for no credit; it is given here anyway.
- **Changes made for this game:**
  - the source ships meshopt-compressed geometry and KTX2 textures; both were removed offline so the
    file loads with the stock three.js GLTFLoader (no extra decoders), and the geometry was dequantized;
  - materials were re-authored in three.js (paint with clearcoat, glass, metal, rubber) so each car can
    take its own paint colour;
  - the body, the four wheels and the two front steering pivots are kept as separate meshes so the
    wheels spin with speed and the front pair steers.

## Additional car models — tevy.dev (CC0)

Four more cars for the class-based car select, all from the same CC0 pipeline as the rally car above,
each processed the same way (meshopt + KTX2 stripped, dequantised, textures dropped because every
material is re-authored in three.js at run time).

| Game file | Class | tevy.dev source | Licence |
| --- | --- | --- | --- |
| `rally-car.glb` | rally | https://tevy.dev/models/rally-car/v1/lod1.glb | CC0 1.0 |
| `formula-car.glb` | formula | https://tevy.dev/models/formula-car/v1/lod1.glb | CC0 1.0 |
| `sports-car.glb` | sports | https://tevy.dev/models/muscle-car/v1/lod1.glb | CC0 1.0 |
| `classic-car.glb` | classic | https://tevy.dev/models/classic-coupe/v1/lod1.glb | CC0 1.0 |
| `pickup-truck.glb` | pickup | https://tevy.dev/models/pickup-truck/v1/lod1.glb | CC0 1.0 |

No attribution is required by CC0; it is given here anyway.

## Ground textures — Poly Haven

All texture maps are **CC0 1.0** (public domain). Downloaded from https://polyhaven.com, resized to
512 px and re-encoded as JPEG for page weight. No other changes.

| File | Poly Haven asset | Author | Licence |
| --- | --- | --- | --- |
| `sand_diff.jpg`, `sand_nor.jpg` | [Red Sand](https://polyhaven.com/a/red_sand) | Poly Haven | CC0 1.0 |
| `road_diff.jpg`, `road_nor.jpg` | [Gravel Road](https://polyhaven.com/a/gravel_road) | Poly Haven | CC0 1.0 |
| `rock_diff.jpg`, `rock_nor.jpg` | [Cliff Side](https://polyhaven.com/a/cliff_side) | Poly Haven | CC0 1.0 |

Everything else (sky, crowd, banners, palm fronds, checker line, dust and spark sprites, terrain,
road ribbon, scenery layout) is generated in code at run time — no other third-party art.

## three.js

- three.js r160, MIT licence, © three.js authors — https://threejs.org
- Vendored as `three.module.js`. `GLTFLoader.js` and `BufferGeometryUtils.js` are the matching r160
  example modules from the three.js repository, MIT licence, with their import paths pointed at the
  vendored `three.module.js`.
