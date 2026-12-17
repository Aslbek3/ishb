import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fmtTime, resumePosition, seekByDigit, stepRate, neighborIndex, keyAction, srtToVtt, assToVtt, subtitleToVtt, parseVtt, cueTextAt,
  pickSiblingSubtitle, isNativeName
} from '../../src/shared/player.ts'
import { buildRemuxArgs, pickH264Encoder, parseDuration, parseOutTime } from '../../src/main/player/remux.ts'

test('fmtTime', () => {
  assert.equal(fmtTime(0), '0:00')
  assert.equal(fmtTime(75.9), '1:15')
  assert.equal(fmtTime(3725), '1:02:05')
  assert.equal(fmtTime(NaN), '0:00')
  assert.equal(fmtTime(-3), '0:00')
  assert.equal(fmtTime(Infinity), '0:00')
})

test('resumePosition: boshi, oxiri, o‘rtasi', () => {
  assert.equal(resumePosition(null, 100), 0)
  assert.equal(resumePosition({ t: 3, d: 100 }, 100), 0)
  assert.equal(resumePosition({ t: 50, d: 100 }, 100), 50)
  assert.equal(resumePosition({ t: 90, d: 100 }, 100), 0) // oxiriga 10s qoldi
  assert.equal(resumePosition({ t: 89.9, d: 100 }, 100), 89.9)
  assert.equal(resumePosition({ t: 50, d: 100 }, NaN), 0)
})

test('seekByDigit, stepRate, neighborIndex', () => {
  assert.equal(seekByDigit(5, 200), 100)
  assert.equal(seekByDigit(0, 200), 0)
  assert.equal(seekByDigit(9, 100), 90)
  assert.equal(stepRate(1, 1), 1.25)
  assert.equal(stepRate(1, -1), 0.75)
  assert.equal(stepRate(2, 1), 2)
  assert.equal(stepRate(0.25, -1), 0.25)
  assert.equal(neighborIndex(3, 0, -1), -1)
  assert.equal(neighborIndex(3, 2, 1), -1)
  assert.equal(neighborIndex(3, 1, 1), 2)
  assert.equal(neighborIndex(3, -1, 1), -1)
})

test('keyAction: klavishlar va Ctrl kombinatsiyalari', () => {
  assert.deepEqual(keyAction({ key: ' ' }), { type: 'toggle' })
  assert.deepEqual(keyAction({ key: 'ArrowLeft' }), { type: 'seek', delta: -5 })
  assert.deepEqual(keyAction({ key: 'ArrowRight', shiftKey: true }), { type: 'seek', delta: 10 })
  assert.deepEqual(keyAction({ key: 'j' }), { type: 'seek', delta: -10 })
  assert.deepEqual(keyAction({ key: '7' }), { type: 'jump', digit: 7 })
  assert.deepEqual(keyAction({ key: '>' }), { type: 'rate', dir: 1 })
  assert.equal(keyAction({ key: 't', ctrlKey: true }), null)
  assert.equal(keyAction({ key: 'w', ctrlKey: true }), null)
  assert.equal(keyAction({ key: 'f', ctrlKey: true }), null)
  assert.equal(keyAction({ key: 'F5' }), null)
})

test('srtToVtt', () => {
  const srt = '\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nSalom\r\n\r\n2\r\n0:01:02,5 --> 0:01:04,25\r\nDunyo\r\n'
  const vtt = srtToVtt(srt)
  assert.ok(vtt.startsWith('WEBVTT\n\n'))
  assert.ok(vtt.includes('00:00:01.500 --> 00:00:03.000'))
  assert.ok(vtt.includes('00:01:02.500 --> 00:01:04.250'))
  assert.ok(!vtt.includes('\r'))
  assert.ok(!vtt.includes(','))
})

test('assToVtt', () => {
  const ass = `[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.50,0:00:04.00,Default,,0,0,0,,{\\i1}Salom, dunyo\\Nikkinchi\nDialogue: 0,0:00:00.10,0:00:01.00,Default,,0,0,0,,Birinchi\n`
  const cues = parseVtt(assToVtt(ass))
  assert.equal(cues.length, 2)
  assert.deepEqual(cues[0], { start: 0.1, end: 1, text: 'Birinchi' })
  assert.equal(cues[1].start, 2.5)
  assert.equal(cues[1].text, 'Salom, dunyo\nikkinchi')
})

test('parseVtt / cueTextAt / subtitleToVtt', () => {
  const cues = parseVtt(srtToVtt('1\n00:00:01,000 --> 00:00:02,000\n<i>Bir</i>\n\n2\n00:00:01,500 --> 00:00:03,000\nIkki'))
  assert.equal(cues.length, 2)
  assert.equal(cueTextAt(cues, 0.5), '')
  assert.equal(cueTextAt(cues, 1.2), 'Bir')
  assert.equal(cueTextAt(cues, 1.7), 'Bir\nIkki')
  assert.equal(cueTextAt(cues, 2.5), 'Ikki')
  assert.equal(cueTextAt(cues, 3), '')
  assert.ok(subtitleToVtt('a.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nx').startsWith('WEBVTT'))
  assert.equal(parseVtt(subtitleToVtt('a.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nx'))[0].start, 1)
  assert.equal(parseVtt(subtitleToVtt('a.srt', '1\n00:00:01,000 --> 00:00:02,000\nx')).length, 1)
})

test('pickSiblingSubtitle va isNativeName', () => {
  const files = ['kino.mp4', 'kino.en.srt', 'kino.srt', 'boshqa.srt', 'kino2.srt', 'KINO.vtt']
  assert.equal(pickSiblingSubtitle(files, '/x/kino.mp4'), 'kino.srt')
  assert.equal(pickSiblingSubtitle(['kino.uz.vtt', 'kino.mp4'], 'C:\\v\\kino.mp4'), 'kino.uz.vtt')
  assert.equal(pickSiblingSubtitle(['a.srt'], 'kino.mp4'), null)
  assert.ok(isNativeName('a.MP4'))
  assert.ok(!isNativeName('a.mkv'))
  assert.ok(!isNativeName('a.ts'))
})

test('remux: kodlovchi tanlash va argumentlar', () => {
  const out = ' V....D libx264              libx264 H.264\n V....D h264_mf              H264 via MediaFoundation\n A....D aac                  AAC\n'
  assert.equal(pickH264Encoder(out), 'libx264')
  assert.equal(pickH264Encoder(' V....D h264_mf   MF\n V....D h264_nvenc  NV'), 'h264_nvenc')
  assert.equal(pickH264Encoder(' V....D mpeg4  MPEG-4\n'), null)
  const copy = buildRemuxArgs('in.ts', 'out.mp4', 'copy', null)
  assert.ok(copy.includes('copy') && !copy.includes('libx264') && copy.includes('+faststart'))
  const tr = buildRemuxArgs('in.mkv', 'out.mp4', 'transcode', 'libx264')
  assert.ok(tr.includes('libx264') && tr.includes('yuv420p'))
  assert.ok(buildRemuxArgs('i', 'o', 'transcode', 'h264_mf').includes('5M'))
  assert.equal(parseDuration('  Duration: 00:01:02.50, start'), 62.5)
  assert.equal(parseOutTime('out_time_us=2500000'), 2.5)
  assert.equal(parseOutTime('frame=3'), null)
})

test('parseRange va mimeOf', async () => {
  const { parseRange, mimeOf } = await import('../../src/main/player/range.ts')
  assert.deepEqual(parseRange(null, 100), { kind: 'full' })
  assert.deepEqual(parseRange('bytes=0-', 100), { kind: 'partial', start: 0, end: 99 })
  assert.deepEqual(parseRange('bytes=10-19', 100), { kind: 'partial', start: 10, end: 19 })
  assert.deepEqual(parseRange('bytes=90-500', 100), { kind: 'partial', start: 90, end: 99 })
  assert.deepEqual(parseRange('bytes=-10', 100), { kind: 'partial', start: 90, end: 99 })
  assert.deepEqual(parseRange('bytes=-1000', 100), { kind: 'partial', start: 0, end: 99 })
  assert.deepEqual(parseRange('bytes=100-', 100), { kind: 'invalid' })
  assert.deepEqual(parseRange('bytes=20-10', 100), { kind: 'invalid' })
  assert.deepEqual(parseRange('garbage', 100), { kind: 'full' })
  assert.equal(mimeOf('/a/b.MP4'), 'video/mp4')
  assert.equal(mimeOf('x.bin'), 'application/octet-stream')
})
