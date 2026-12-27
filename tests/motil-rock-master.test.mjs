import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import test from 'node:test';

const EXPECTED_BYTES = 916_340;
const EXPECTED_SHA256 = '1b3b78628860185df2f9a5ea44d53f35f9e1429a1ebebf5919805d2940c59a12';
const heroSource = await readFile(new URL('../app/landing-stone.tsx', import.meta.url), 'utf8');
const glbUrlMatch = heroSource.match(/const GLB_URL = '([^']+)'/);
assert.ok(glbUrlMatch, 'landing-stone.tsx must declare a canonical GLB_URL');
const CANONICAL_GLB_URL = glbUrlMatch[1];

let cachedFetch;
function fetchCanonicalGlb() {
  if (!cachedFetch) {
    cachedFetch = (async () => {
      let lastError;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetch(CANONICAL_GLB_URL, { signal: AbortSignal.timeout(30_000) });
          assert.equal(response.status, 200, `canonical GLB must return HTTP 200, got ${response.status}`);
          const buffer = Buffer.from(await response.arrayBuffer());
          return { response, buffer };
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError;
    })();
  }
  return cachedFetch;
}

function parseGlb(data) {
  assert.equal(data.toString('utf8', 0, 4), 'glTF');
  assert.equal(data.readUInt32LE(4), 2);
  assert.equal(data.readUInt32LE(8), data.byteLength);
  const jsonLength = data.readUInt32LE(12);
  assert.equal(data.toString('utf8', 16, 20), 'JSON');
  const gltf = JSON.parse(data.toString('utf8', 20, 20 + jsonLength));
  const binHeader = 20 + jsonLength;
  assert.equal(data.toString('utf8', binHeader + 4, binHeader + 8), 'BIN\0');
  const binStart = binHeader + 8;
  assert.ok(binStart <= data.byteLength);
  return { gltf, binStart };
}

test('Rock Master v2 canonical GLB is hosted with CORS, pinned hash, and within the 1MB budget', async () => {
  const { response, buffer: data } = await fetchCanonicalGlb();
  const contentType = response.headers.get('content-type') ?? '';
  assert.ok(contentType.includes('model/gltf-binary') || contentType.includes('application/octet-stream'), `unexpected content-type ${contentType}`);
  assert.ok(response.headers.get('access-control-allow-origin'), 'cross-origin hero fetch requires CORS headers');
  assert.ok(data.byteLength > 100_000 && data.byteLength < 1_000_000, 'GLB must stay under 1,000,000 bytes');
  assert.equal(data.byteLength, EXPECTED_BYTES);
  assert.equal(createHash('sha256').update(data).digest('hex'), EXPECTED_SHA256);
  assert.equal(existsSync(new URL('../public/motil-rock-master-v1.glb', import.meta.url)), false, 'superseded v1 GLB must not be served');
  assert.equal(existsSync(new URL('../public/motil-rock.glb', import.meta.url)), false);
  assert.equal(existsSync(new URL('../motil-rock.glb', import.meta.url)), false);
});

test('Rock Master v2 embeds its PBR copper sulfide texture maps inside the GLB', async () => {
  const { buffer: data } = await fetchCanonicalGlb();
  const { gltf, binStart } = parseGlb(data);
  assert.equal(gltf.asset.version, '2.0');
  assert.ok(Array.isArray(gltf.materials) && gltf.materials.length === 1);
  const material = gltf.materials[0];
  assert.equal(material.name, 'MOTIL_CopperSulfide_PBR_v2');
  assert.equal(material.pbrMetallicRoughness?.baseColorTexture?.index, 2);
  assert.equal(material.pbrMetallicRoughness?.metallicRoughnessTexture?.index, 1);
  assert.equal(material.occlusionTexture?.index, 1, 'ORM texture is shared between occlusion and metallic-roughness');
  assert.equal(material.normalTexture?.index, 0);
  // Scalar factors stay at glTF default 1 so the baked ORM texture drives metal vs non-metal contrast.
  assert.equal(material.pbrMetallicRoughness.metallicFactor ?? 1, 1);
  assert.equal(material.pbrMetallicRoughness.roughnessFactor ?? 1, 1);

  for (const texture of gltf.textures) {
    const image = gltf.images[texture.source];
    assert.ok(image, 'texture source must exist');
    assert.ok(Number.isInteger(image.bufferView), 'texture image must be embedded in a bufferView, not an external URI');
    const view = gltf.bufferViews[image.bufferView];
    const start = binStart + (view.byteOffset ?? 0);
    const bytes = data.subarray(start, start + view.byteLength);
    assert.equal(bytes.byteLength, view.byteLength);
    if (image.mimeType === 'image/png') {
      assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    } else {
      assert.equal(image.mimeType, 'image/jpeg');
      assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    }
  }
  const normalImage = gltf.images[gltf.textures[0].source];
  assert.equal(normalImage.mimeType, 'image/png');
});

test('Rock Master v2 geometry has UVs, sculpted triangles, and a closed surface with no open boundary edges', async () => {
  const { buffer: data } = await fetchCanonicalGlb();
  const { gltf, binStart } = parseGlb(data);
  const meshPrimitives = gltf.meshes.flatMap((mesh) => mesh.primitives);
  assert.ok(meshPrimitives.length > 0);
  const sectors = Array(8).fill(0);
  const edgeUsage = new Map();
  const key = (v) => v.map((x) => x.toFixed(6)).join(':');
  let faceCount = 0;

  for (const primitive of meshPrimitives) {
    for (const attr of ['POSITION', 'NORMAL', 'TEXCOORD_0']) {
      assert.ok(primitive.attributes[attr] !== undefined, `${attr} must be present`);
    }
    const uvAccessor = gltf.accessors[primitive.attributes.TEXCOORD_0];
    const uvView = gltf.bufferViews[uvAccessor.bufferView];
    const uvBase = binStart + (uvView.byteOffset ?? 0) + (uvAccessor.byteOffset ?? 0);
    const uvStride = uvView.byteStride ?? 8;
    for (let i = 0; i < uvAccessor.count; i++) {
      const u = data.readFloatLE(uvBase + i * uvStride);
      const v = data.readFloatLE(uvBase + i * uvStride + 4);
      assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, 'UVs must be normalized inside [0, 1]');
    }

    const accessor = gltf.accessors[primitive.attributes.POSITION];
    const view = gltf.bufferViews[accessor.bufferView];
    assert.equal(accessor.componentType, 5126);
    assert.equal(accessor.type, 'VEC3');
    const byteStart = binStart + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const step = view.byteStride ?? 12;
    const vertices = [];
    for (let i = 0; i < accessor.count; i++) {
      const p = byteStart + i * step;
      const v = [data.readFloatLE(p), data.readFloatLE(p + 4), data.readFloatLE(p + 8)];
      assert.ok(v.every(Number.isFinite), 'position must be finite');
      vertices.push(v);
    }

    assert.ok(Number.isInteger(primitive.indices), 'v2 uses indexed triangles');
    const indexAccessor = gltf.accessors[primitive.indices];
    assert.equal(indexAccessor.componentType, 5123);
    const indexView = gltf.bufferViews[indexAccessor.bufferView];
    const indexBase = binStart + (indexView.byteOffset ?? 0) + (indexAccessor.byteOffset ?? 0);
    const indices = [];
    for (let i = 0; i < indexAccessor.count; i++) {
      const value = data.readUInt16LE(indexBase + i * 2);
      assert.ok(value < vertices.length);
      indices.push(value);
    }

    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]]];
      const ab = b.map((v, j) => v - a[j]);
      const ac = c.map((v, j) => v - a[j]);
      const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      const sector = Math.floor((((Math.atan2(n[0], n[2]) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2)) * 8) % 8;
      sectors[sector]++;
      const keys = [key(a), key(b), key(c)];
      for (const [u, v] of [[keys[0], keys[1]], [keys[1], keys[2]], [keys[2], keys[0]]]) {
        const edge = u < v ? `${u}|${v}` : `${v}|${u}`;
        edgeUsage.set(edge, (edgeUsage.get(edge) ?? 0) + 1);
      }
      faceCount++;
    }
  }

  assert.equal(faceCount, 1440);
  for (const count of sectors) assert.ok(count >= 40, `all 8 azimuth sectors must be sculpted, got ${sectors.join(',')}`);
  let openBoundaryEdges = 0;
  let manifoldEdges = 0;
  for (const used of edgeUsage.values()) {
    if (used === 1) openBoundaryEdges++;
    if (used === 2) manifoldEdges++;
  }
  assert.equal(openBoundaryEdges, 0, 'surface must be closed with zero open boundary edges');
  assert.ok(manifoldEdges / edgeUsage.size > 0.995, 'over 99.5% of welded edges must be strictly manifold');
});
