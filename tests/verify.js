const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const Vision = require('../vision');
const Solver = require('../solver');
const expected = require('./expected.json');
const templates = JSON.parse(fs.readFileSync(path.join(__dirname, '../templates.js'), 'utf8')
  .replace(/^const DIGIT_TEMPLATES = /, '').trim().replace(/;$/, ''));

// sips is built into macOS and lets the tests exercise the same JPEG inputs
// while keeping the production browser application dependency-free.
function decode(file, directory) {
  const output = path.join(directory, path.basename(file) + '.bmp');
  execFileSync('sips', ['-s', 'format', 'bmp', file, '--out', output], {stdio: 'ignore'});
  const buffer = fs.readFileSync(output);
  const width = buffer.readInt32LE(18), signedHeight = buffer.readInt32LE(22);
  const height = Math.abs(signedHeight), offset = buffer.readUInt32LE(10);
  const stride = Math.ceil(width * 3 / 4) * 4;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sourceY = signedHeight < 0 ? y : height - y - 1;
    for (let x = 0; x < width; x++) {
      const p = offset + sourceY * stride + x * 3, i = (y * width + x) * 4;
      data[i] = buffer[p + 2]; data[i + 1] = buffer[p + 1]; data[i + 2] = buffer[p]; data[i + 3] = 255;
    }
  }
  return {width, height, data};
}
function verify(label, images, truth) {
  const result = Vision.recognizeScreenshots(images, {templates});
  assert.equal(result.alignment.complete, true, label);
  assert.deepEqual(result.alignment.unmatched, [], label);
  const {w,h,side,top} = result.dimension;
  assert.deepEqual([w,h,side,top], truth.dimensions, label);
  assert.equal(result.merged.coverage.filter(Boolean).length, w*h, label);
  assert.equal(result.merged.disagreements.length, 0, label);
  const repaired = Solver.repairClues(result.clues.rows, result.clues.cols);
  const rows = repaired.rows.map(line => line.values), cols = repaired.cols.map(line => line.values);
  assert.deepEqual(rows, truth.rows, label);
  assert.deepEqual(cols, truth.cols, label);
  const checked = Solver.check(rows, cols, result.merged.observed);
  assert.equal(checked.base.status, 'unique', label);
  const diff = checked.diff.map(d => [Math.floor(d.index/w)+1, d.index%w+1, d.from, d.to]);
  assert.deepEqual(diff, truth.diff, label);
  console.log(`${label}: ${images.length} кадр(ов), ${w}×${h}, ${diff.length} ошибок — OK`);
}
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nonogram-'));
try {
  const old = [45,37,46,41,40].map(id => decode(path.join(__dirname, '../example', `${id}.jpeg`), directory));
  const list = [927132,927127,927129,927123,927131,927125,927124,927130,927126,927128];
  const fresh = new Map(list.map(id => [id, decode(path.join(__dirname, '../example-35x45', `${id}.jpg`), directory)]));
  verify('Первый пример, перемешанный порядок', old, expected.old);
  verify('Новый пример, перемешанный порядок', list.map(id => fresh.get(id)), expected.fresh);
  verify('Новый пример без обзорных кадров', list.filter(id => id!==927125&&id!==927126).map(id => fresh.get(id)), expected.fresh);
  verify('Новый пример из двух обзорных кадров', [fresh.get(927125),fresh.get(927126)], expected.fresh);
} finally {fs.rmSync(directory, {recursive:true,force:true});}
