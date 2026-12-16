# PeerChat moderation data

`moderation-data.mjs` is generated from the
[MIT-licensed PeerChat desktop snapshot](https://github.com/p2plabsxyz/peerchat/tree/66b70d3ca01da543ea6372c6e2b66f0e993f9be0)
pinned in `scripts/update-peerchat-moderation-data.mjs`, so the phone blocks the
same words and domains as PeerSky Desktop. Each source file in that snapshot
says where it comes from and under what license:

- `bad-words.txt`: English, PeerChat's cut of Luis von Ahn's list of offensive
  words (Carnegie Mellon University).
- `bad-words-ldnoobw.txt`: more languages, picked from the
  [LDNOOBW lists](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words)
  by Shutterstock (CC BY 4.0).
- `bad-words-toxicity-200.txt`: more languages, picked from
  [Toxicity-200](https://github.com/facebookresearch/flores/tree/main/toxicity)
  by the NLLB team at Meta AI (CC BY-SA 4.0). `PEERCHAT_TOXICITY_200_WORDS` is
  shared under the same license.
- `adult-domains.hosts`: the
  [StevenBlack hosts project](https://github.com/StevenBlack/hosts)'s porn-only
  list (MIT), with its sources named in the generated header.

`word-match.mjs` finds the words the way PeerChat's `lib/word-match.js` does on
the desktop; keep the two in step.

Regenerate the file explicitly with:

```sh
npm run update:peerchat-moderation-data
```

or, from a local PeerChat checkout at the pinned commit:

```sh
npm run update:peerchat-moderation-data -- --from ../peerchat
```

Either way each file must be within its size limit and match its SHA-256 pin.
The generated file is committed so normal mobile builds are reproducible and
do not require network access.
