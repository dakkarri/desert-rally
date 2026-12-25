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

## three.js

- three.js r160, MIT licence, © three.js authors — https://threejs.org
- Vendored as `three.module.js`. `GLTFLoader.js` and `BufferGeometryUtils.js` are the matching r160
  example modules from the three.js repository, MIT licence, with their import paths pointed at the
  vendored `three.module.js`.
