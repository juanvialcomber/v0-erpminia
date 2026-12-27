# MOTIL Rock Master v2 — sulfuros de cobre y cuarzo

Estado: reemplaza a Rock Master v1 en la landing. Vista de control 360 disponible en preview (`/rock-master-360`).

## Fuente única

- URL canónica servida: `https://ttlptyheuqeotadtcbaw.supabase.co/storage/v1/object/public/public-assets/motil-rock-master-v2.glb`
- Bucket público dedicado: `public-assets` en el proyecto Supabase de MOTIL (`ttlptyheuqeotadtcbaw`), sin políticas de escritura pública.
- Tamaño exacto: **916.340 bytes** (< presupuesto de 1.000.000 bytes).
- SHA-256: `1b3b78628860185df2f9a5ea44d53f35f9e1429a1ebebf5919805d2940c59a12`.
- `public/motil-rock-master-v1.glb` se retira del repositorio para no mantener dos activos héroe distintos.
- El dominio `*.supabase.co` está permitido en `connect-src` de `proxy.ts` y `next.config.js`. Además `connect-src` incluye `blob:` porque Three.js `GLTFLoader` usa `ImageBitmapLoader` (`fetch` a `blob:`) para las texturas embebidas; sin `blob:` el navegador bloquea esas texturas por CSP y la roca sale blanca. El almacenamiento responde con `content-type: model/gltf-binary`, `access-control-allow-origin: *` y `cache-control: public, max-age=31536000`, sin pasar por el proxy de locale/cookies de Next.

## Geología y materiales (inspiración en pórfidos cupríferos chilenos)

- **Calcosina**: gris plomo oscuro a negra con lustre metálico y fractura concoidea.
- **Bornita**: cobre rojizo y bronce metálico en lentes y bordes de fractura.
- **Calcopirita**: dorado latón metálico en cristales y vetillas.
- **Cuarzo de ganga**: vetas y lentes lechosos de baja metalicidad (tipo stockwork / brecha hidrotermal).

El color, la rugosidad y la metalicidad ya no dependen de colores por vértice (`COLOR_0`): viven en texturas PBR embebidas en el GLB:

- `baseColorTexture`: albedo horneado (JPEG embebido).
- `metallicRoughnessTexture` y `occlusionTexture`: mapa ORM compartido (JPEG embebido).
- `normalTexture`: microrelieve tangente horneado (PNG embebido), nombre del material `MOTIL_CopperSulfide_PBR_v2`.

## Iluminación, encuadre y movimiento

- La geometría y los materiales provienen solo del GLB; el visor no repinta albedo ni inyecta shaders.
- Iluminación de estudio por imagen (IBL) generada con `PMREMGenerator` a partir de paneles softbox cálidos y neutros, complementada con luces direccionales suaves (`ACESFilmicToneMapping`, `SRGBColorSpace`).
- Encuadre por dimensiones reales de la caja envolvente (`Box3.getSize`), no por la esfera envolvente: la roca ocupa ~70 % del ancho útil del escenario sin recortarse (tamaño ajustado tras feedback visual).
- Ángulo hero nativo horneado a `yaw = 0`, ligero pitch base (`0.16 rad`) y balanceo suave **acotado** (`±0.28 rad` alrededor del ángulo hero) en vez de rotación infinita que alejaba la composición del encuadre aprobado.
- Interacción por arrastre (`pointerdown`/`pointermove` con captura de puntero) y teclado (`ArrowLeft`, `ArrowRight`, `ArrowUp`, `ArrowDown`, `Home`/`0` para recentrar).

## Fallback y rollback

- La imagen estática `/brand/hero-stone.png` se muestra mientras carga el GLB y de forma permanente si WebGL no está disponible, falla la descarga del GLB o se pierde el contexto WebGL (`webglcontextlost`).
- `prefers-reduced-motion: reduce` detiene la animación continua y solo renderiza al interactuar.
- Rollback inmediato sin redeploy de código: definir `NEXT_PUBLIC_MOTIL_HERO_3D=disabled` y redesplegar la variable de entorno (o revertir el PR).

## Verificación

- `tests/landing-hero-3d.test.mjs`: contrato de escena, IBL, encuadre por silueta, fallback, accesibilidad y bandera de rollback.
- `tests/motil-rock-master.test.mjs`: descarga la URL canónica real y verifica HTTP/CORS, tamaño, SHA-256, mapas PBR embebidos con firmas mágicas válidas, UVs en `[0,1]`, distribución de normales en 8 sectores y 0 aristas de borde abiertas.
- QA visual real en navegador con WebGL y en `/rock-master-360?angle=0|90|180|270` antes de merge.
