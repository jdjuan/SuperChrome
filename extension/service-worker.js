// The background starts here since 3.56.1. The new file name matters: files replaced while the browser was closed left it
// running the background it had saved under the old name, for good. Under a new name it has to load this one, so every
// browser stuck on an old background recovers the next time it starts. From here on the background notices by itself
// (self-update-background.js).
importScripts('background.js');
