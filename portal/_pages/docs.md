---
title: My Site — Docs
description: Documentation entry point — a featured guide plus per-project documentation cards.
permalink: /docs/
layout: entry
modal: false
nav_label: Docs
nav_order: 2

hero:
  eyebrow: Documentation
  title: Docs
  lead: Pick a guide below — the featured card is the wide entry point, followed by the project documentation grid.
  actions:
    - label: ← Back to Portal
      url: /
      style: primary

# Entry layout front matter (no blocks: array needed): the
# featured card spans the full display width, the catalog grid
# follows. Replace with your own docs set and docs_sites entries.
featured:
  title: Guide Title
  description: Replace with your own featured documentation set — install, configure, and developer reference pages live behind this card.
  icon: /assets/img/logo.svg
  badge: Node.js
  category: Documentation
  tags: [guide, reference]
  actions:
    - label: Read the docs
      url: /docs/guide/
      style: primary

catalog: true
catalog_title: Project Documentation
---
