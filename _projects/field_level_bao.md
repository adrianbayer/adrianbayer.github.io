---
layout: project
title: "Field-Level and LLM-Optimized BAO Reconstruction"
description: "Sharpening the cosmic ruler that measures how the Universe expands, by rebuilding the map of its beginnings."
importance: 2
recent: true
banner: matter
image: field_level_bao
lead: field_level_bao_fig
plate: true
lead_wide: true
lead_alt: "Five square maps in a row, in black, purple and orange: the galaxy field, three reconstructions labeled traditional, explicit field-level and implicit field-level, and the linear field. The reconstructions look more like the linear field from left to right."
lead_caption: "One slice of a simulated universe. Starting from the galaxies (far left), three methods try to recover the smooth early pattern of matter, called the linear field (far right): the traditional method, simulate-and-adjust (\"explicit\"), and a neural network (\"implicit\"). Each comes closer than the one before. Figure 2 of [Bayer et al. (2026)](https://arxiv.org/abs/2603.15732)."
header:
  teaser: /assets/img/projects/field_level_bao.jpg
year: "2026"
with: "Liam Parker, Shihui Zang, Moritz Münchmeyer, David Valcin, Shi-Fan Chen, Chirag Modi and others"
papers:
  - title: "Field-Level Inference from Galaxies: BAO Reconstruction"
    authors: "Adrian E. Bayer, Liam Parker, David Valcin, Shi-Fan Chen, Chirag Modi, Uroš Seljak"
    year: "2026"
    url: https://arxiv.org/abs/2603.15732
  - title: "MadEvolve: LLM-Optimized BAO Reconstruction and Cosmological Constraints from DESI DR1"
    authors: "Shihui Zang, Adrian E. Bayer, Moritz Münchmeyer"
    year: "2026"
    url: https://arxiv.org/abs/2612.36655
---

Sound waves in the early Universe left a preferred distance between galaxies, known as baryon acoustic oscillations (BAO). We use it as a ruler to measure how the Universe expands. Gravity has since blurred the ruler by moving the galaxies, and undoing that motion is called reconstruction. I led [a new way to do it that rebuilds the whole map of the early Universe](https://arxiv.org/abs/2603.15732), and it makes the ruler much sharper.

## Three ways to rewind gravity

Field-level inference ("field" is a physicist's word for a map) works with the whole map of galaxies. One way is to guess how the Universe began, simulate it forward, and adjust the guess until it matches the map we observe. Another starts from the traditional method and lets a neural network, trained on simulated universes, fill in what it misses. A third keeps the traditional method, which is based on perturbation theory, and lets large language models (LLMs), the AI behind chatbots, improve it in an evolutionary loop.

## A sharper cosmic ruler

We tried both field-level methods on simulated catalogs made to look like those of the Dark Energy Spectroscopic Instrument (DESI), which is mapping millions of galaxies. For luminous red galaxies, a bright type that can be seen at great distances, the first way improved the measurement of the ruler by 26% over the traditional method, and the neural network improved it by 35%. For a denser sample of nearby bright galaxies, the gain reached 46%.

## Answers you can trust

We repeated the whole analysis on 1,000 simulated catalogs to check that our error bars mean what they say. They do, even when we start from the wrong amount of matter in the Universe.

## Evolving the traditional method

Shihui Zang, whom I co-advise with Moritz Münchmeyer, led [the third approach](https://arxiv.org/abs/2612.36655). In a framework called MadEvolve, LLMs propose changes to the reconstruction code, and the best versions are kept and improved over many rounds. The search found a new algorithm, TWIST, which tightened the measurements from the luminous red galaxies in DESI's first data release by up to 15%. On the same data, both TWIST and the neural network bring the results closer to ΛCDM, the standard model of cosmology, than the traditional method does, giving us more insight into the nature of dark energy and the mass of the neutrino.

A sharper ruler gives a sharper view of dark energy, the unknown cause of the Universe's accelerating expansion, and DESI's growing maps are the perfect place to use it. Rebuilding the early Universe is also the first step toward [a digital twin of our own](/projects/multimodal_cosmos/).
