# Repository boundaries

This repository is the general-purpose MimaTAVERN application. Work from the
latest complete production source; do not overwrite newer changes with an older
checkout. Preserve runtime features, imported resources, stored history and data.

## Independent user resources

Never embed a user's character cards, personas, worldbooks, prompts, status bars,
regular expressions, themes, protocols, stories, chats, saves, personal details or
API credentials in application code, documentation, examples or release files.
Deliver those resources separately for explicit user import. Never implement a
resource-specific identity table, auto-mount, prompt or parser branch in core.

Parsing, rendering, compatibility signatures and field definitions come from
explicitly imported resource declarations and frozen per-message snapshots.
Do not infer a private resource from page counts, record IDs, names or file paths.
Preserve all generic engines and existing browser data. Do not clear, remount,
rename or rewrite user resources as a shortcut for removing built-in content.

Every shipping file needs purpose, origin, approval and an exact content hash in
scripts/public-resources.json. New images, SVG, fonts, data, themes and plugins
are rejected by default until their public source and distribution permission
are reviewed. Approval metadata must describe the actual owner's authorization;
adding a filename or inventing an approval statement is not authorization.
Do not publish private names, low-entropy name hashes or private resource
fingerprints in a blacklist. User imports remain outside this build-time gate.

## Release requirements

Run node scripts/verify-repository.mjs, node scripts/verify-license.mjs .,
node scripts/package-release.mjs and node scripts/verify-release-archive.mjs.
Run node scripts/package-repository.mjs for a complete repository replacement.
Runtime inventory: scripts/release-files.json. Repository inventory:
scripts/repository-files.json. Neither artifact may contain tests, audits,
rollback tools, user data or stale delivery files. Keep auxiliary evidence out
of this working tree. Preserve .nojekyll, necessary workflows and all licenses.

Use actual browser interactions for UI changes and preserve imported resources
across reloads and upgrades. Verify historical snapshots without rewriting their
bytes or digests. Do not claim real-device or external-provider testing unless it
was performed. Never rewrite Git history or change repository/Pages settings as
part of a file cleanup.
