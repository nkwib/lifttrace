import test from 'node:test';
import assert from 'node:assert/strict';
import { detailMedia, pickerFrames } from '../src/lib/catalog/media.js';

const none = new Set();
test('a credit names only the pictures the details put on screen', () => {
  const gif = {img_url:'https://x/still.jpg', gif_url:'https://x/move.gif'};
  // The card plays the GIF and hides the still.
  assert.deepEqual(detailMedia(gif,none),['https://x/move.gif']);
  assert.deepEqual(detailMedia(gif,new Set([gif.gif_url])),['https://x/still.jpg']);
  const frames = {img_url:'https://x/a.jpg', gif_url:'https://x/b.jpg'};
  assert.deepEqual(detailMedia(frames,none),['https://x/a.jpg','https://x/b.jpg']);
  assert.deepEqual(detailMedia({...gif,video_url:'https://x/v.mp4'},none),['https://x/v.mp4','https://x/still.jpg']);
  // A large picker tile animates the GIF, or holds the still with reduced motion.
  assert.deepEqual(pickerFrames(gif,none,{large:true}).shown,['https://x/move.gif']);
  assert.deepEqual(pickerFrames(gif,none,{large:true,reduced:true}).shown,['https://x/still.jpg']);
  assert.deepEqual(pickerFrames(frames,none,{large:true}).shown,['https://x/a.jpg','https://x/b.jpg']);
  assert.deepEqual(pickerFrames(frames,none,{large:true,reduced:true}).shown,['https://x/a.jpg']);
  assert.deepEqual(pickerFrames({},none,{large:true}).shown,[]);
});
