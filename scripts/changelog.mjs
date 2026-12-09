#!/usr/bin/env node
// Writes guide/changelog.md, the guide's "What's new" page, from the notes
// on the GitHub releases, newest first:
//
//   node scripts/changelog.mjs
//
// publish-docs.sh and the docs:* scripts run it, so the page is never edited
// by hand and isn't committed: to change it, edit the release's notes.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// Releases whose GitHub notes don't say anything useful to a reader.
const INSTEAD = { '0.1.0': 'The first release.' };

const releases = JSON.parse(
  execFileSync('gh', ['api', '--paginate', '--slurp', 'repos/tarwin/tiny-tally/releases?per_page=100'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
)
  .flat()
  .filter((r) => !r.draft && !r.prerelease)
  .sort((a, b) => b.published_at.localeCompare(a.published_at));
if (!releases.length) throw new Error('GitHub returned no releases');

// The notes become VitePress source, where HTML, <!--@include--> and <<<
// file imports, ::: containers and {attributes} all do something. Notes need
// none of them, so stop rather than publish one.
const UNSAFE = /<[^\s\d=]|:::|\{/;

const day = new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeZone: 'UTC' });

const sections = releases.map((r) => {
  const version = r.tag_name.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Unexpected release tag: ${r.tag_name}`);
  const notes = (INSTEAD[version] ?? r.body ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,5}(?=\s)/gm, '###') // the version is the h2
    .trim();
  const unsafe = notes.split('\n').find((line) => UNSAFE.test(line));
  if (unsafe) throw new Error(`${r.tag_name}'s notes have HTML, ::: or { in them; reword this line: ${unsafe}`);
  return `## ${version} {#v${version.replaceAll('.', '-')}}

<p class="ReleaseDate">${day.format(new Date(r.published_at))}</p>

${notes}
`;
});

writeFileSync(
  new URL('../guide/changelog.md', import.meta.url),
  `---
title: What's new
description: What changed in each version of Tiny Tally.
outline: 2
editLink: false
prev: false
next: false
---

# What's new

What changed in each version of Tiny Tally, newest first. To get the latest, [download it](https://apps.tarwin.art/tiny-tally/){target="_self"} or choose **Check for Updates…** in the app.

${sections.join('\n')}`,
);
console.log(`guide/changelog.md: ${releases.length} versions, ${releases[0].tag_name} the newest.`);
