# Clean Ocean (PlayCanvas MIT + Poly Haven CC0)

Clean-room real-time ocean and atmospheric scattering project built from published academic papers.

## Features

- **Two-cascade Tessendorf FFT ocean** executed in WebGL2 fragment shaders using Stockham autosort radix-2 butterfly passes (`128`, `256`, or `512`).
- **Physical water optics:** Beer-Lambert spectral absorption, screen-space refraction with depth rejection, wave-crest subsurface scattering, Schlick Fresnel, GGX glitter path, lightweight screen-space rock reflections, Jacobian/shoreline cellular foam, shallow caustics approximation, and underwater Snell's window.
- **Bruneton/Hillaire-style atmosphere:** GPU Transmittance LUT, horizon-biased Sky View LUT, solar disc with limb darkening, ozone absorption, and dynamic PlayCanvas PBR `envAtlas` synchronization.
- **Vast sandbar island & separate rocky reef shoal:** sweeping bare golden-cream sand mound with only a sparse cluster of swaying coconut palms (zero grass, zero jungle) isolated by a wide deep ocean channel from a separate rocky reef & sea-stack area built with the six Poly Haven CC0 GLB scans.
- **Commercial-friendly licensing:** MIT source code, MIT PlayCanvas/Vite dependencies, and verbatim CC0 Poly Haven assets.

## Commands

```sh
npm install
npm run dev
npm test
npm run build
npm run preview
```

## Structure

- `src/ocean/` — spectrum math, GPU Stockham FFT, Worley foam generator, adaptive radial mesh, surface shaders, `OceanSystem`
- `src/sky/` — physical atmosphere math, Transmittance/SkyView/Equirect GPU shaders, sky dome, `SkySystem`
- `src/scene/` — analytical coastal terrain, CC0 rock loader, orbit/free-fly camera controller, UI controls
- `public/assets/` — verbatim Poly Haven CC0 models and 2K PBR textures
- `tests/` — spectrum/FFT, atmosphere, terrain, and license/asset compliance checks
