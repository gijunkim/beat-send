# Working license templates

You can skip Word templates entirely with `delivery prepare --license-pdf PATH`. For automated rendering, the renderer reads only the working DOCX files in the [private license directory](../../docs/STORAGE.md). Keep the original Word files and reference paragraph exports in the separate private originals directory. Keep customer examples out of source code, tests and Git.

- WAV_LICENSE.docx and TRACKOUT_LICENSE.docx have a first paragraph ending in `“{{beatName}}” TIER LICENSE CONTRACT | {{customerName}}`, with the actual tier in place of TIER.
- UNLIMITED_LICENSE.docx uses `{{effectiveDate}}`, `{{customerName}}`, `{{beatName}}` and `{{price}}` exactly once each in the first paragraph. The writer line begins with `{{customerName}},` and the invoice header contains `Invoice# {{invoiceNumber}}`.

Changing a working template invalidates its existing approvals. Verify the rendered PDF before approving a new draft. See the [contract review](../../docs/CONTRACT_AUDIT.md) before using a template.
