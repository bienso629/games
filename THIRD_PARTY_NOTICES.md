# Third-Party Notices

This project (`clean-ocean-playcanvas`) is a clean-room implementation licensed under the MIT License (see `LICENSE`). All shaders, FFT passes, atmosphere LUT passes, procedural terrain generation, foam generation, and scene controls were written from scratch based on published academic literature.

## Runtime & Build Dependencies

- **PlayCanvas Engine (`playcanvas`)**
  - License: MIT License
  - Copyright (c) 2011-2026 PlayCanvas Ltd.
  - Repository: https://github.com/playcanvas/engine
- **Vite (`vite`)** (development/build tool only)
  - License: MIT License
  - Copyright (c) 2019-present Yuxi (Evan) You and Vite contributors
  - Repository: https://github.com/vitejs/vite

## Bundled 3D Models & Textures (CC0 Public Domain)

All models under `public/assets/models/` and PBR texture sets under `public/assets/textures/` originate from **Poly Haven** (https://polyhaven.com) and are dedicated to the public domain under **CC0 1.0 Universal** (https://creativecommons.org/publicdomain/zero/1.0/):

### Models (`public/assets/models/`)
- `boulder_01.glb` — https://polyhaven.com/a/boulder_01
- `coast_rocks_01.glb` — https://polyhaven.com/a/coast_rocks_01
- `coast_rocks_03.glb` — https://polyhaven.com/a/coast_rocks_03
- `coast_rocks_05.glb` — https://polyhaven.com/a/coast_rocks_05
- `rock_09.glb` — https://polyhaven.com/a/rock_09
- `sand_rocks_small_01.glb` — https://polyhaven.com/a/sand_rocks_small_01

### Textures (`public/assets/textures/`)
- `coast_sand_01` — https://polyhaven.com/a/coast_sand_01
- `coast_land_rocks_01` — https://polyhaven.com/a/coast_land_rocks_01
- `rock_face_03` — https://polyhaven.com/a/rock_face_03

## Additional Open-Licensed Assets (CC BY 4.0)

- **`public/assets/models/shark.glb`** — Source: **BabylonJS/MeshesLibrary** (https://github.com/BabylonJS/MeshesLibrary/blob/master/shark.glb)
  - License: **Creative Commons Attribution 4.0 International (CC BY 4.0)** (https://creativecommons.org/licenses/by/4.0/)
  - Modifications: Converted embedded 2048x2048 PNG textures (albedo, normal, occlusion) to JPEG (`yuvj444p`) to reduce web bundle size from 15.3 MB to 4.67 MB, and migrated material declaration from `KHR_materials_pbrSpecularGlossiness` to standard glTF 2.0 `pbrMetallicRoughness`. Geometry, 31-bone skeleton, and baked animations (`swimming`, `circling`, `bite`) are preserved unchanged.

## Academic References

- Jerry Tessendorf, *Simulating Ocean Water*, SIGGRAPH 2001 / 2004 Course Notes.
- Eric Bruneton and Fabrice Neyret, *Precomputed Atmospheric Scattering*, Computer Graphics Forum (EGSR), 2008.
- Sebastien Hillaire, *A Scalable and Production Ready Sky and Atmosphere Rendering Technique*, Computer Graphics Forum (EGSR), 2020.
- James W. Cooley and John W. Tukey, *An Algorithm for the Machine Calculation of Complex Fourier Series*, Mathematics of Computation, 1965.

## Explicit Exclusions

No source code, shaders, bundled editor modules, Blender scenes (`coast.blend`), baked coast geometry (`coast.glb`), baked bathymetry (`bathymetry.u16`), buoy props, or unverified assets (`saltreach_src.glb`) from the parent repository are included or imported.
