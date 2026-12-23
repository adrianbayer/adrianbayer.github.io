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
  - title: "MadEvolve: LLM-Optimized BAO Reconstruction and Cosmological Constraints from DESI DR1"
    authors: "Shihui Zang, Adrian E. Bayer, Moritz Münchmeyer"
    year: "2026"
    url: https://arxiv.org/abs/2612.36655
  - title: "Field-Level Inference from Galaxies: BAO Reconstruction"
    authors: "Adrian E. Bayer, Liam Parker, David Valcin, Shi-Fan Chen, Chirag Modi, Uroš Seljak"
    year: "2026"
    url: https://arxiv.org/abs/2603.15732
---

Sound waves in the early Universe left a preferred distance between galaxies, known as baryon acoustic oscillations (BAO). We use it as a ruler to measure how the Universe expands. Gravity has since blurred the ruler by moving the galaxies, and undoing that motion is called reconstruction. We have developed three new ways to do it, and each one makes the ruler sharper.

## Three ways to rewind gravity

The traditional method uses perturbation theory, a simplified description of how gravity moves matter on large scales, to estimate how far the galaxies have moved and shift them back. Our first way keeps this approach and lets large language models (LLMs), the AI behind chatbots, improve it in an evolutionary loop.

The other two use field-level inference ("field" is a physicist's word for a map), which works with the whole map of galaxies. One guesses how the Universe began, simulates it forward, and adjusts the guess until it matches the map we observe. The other starts from the traditional method and lets a neural network, trained on simulated universes, fill in what it misses.

## Evolving a better algorithm

Shihui Zang of the University of Wisconsin–Madison, whom I co-advise with Moritz Münchmeyer, led [the search with MadEvolve](https://arxiv.org/abs/2612.36655), a tool that evolves computer code. In each round, an LLM proposes a change to a reconstruction program, the new version is scored on simulated catalogs made to look like those of the Dark Energy Spectroscopic Instrument (DESI), which is mapping millions of galaxies, and the best versions become parents for the next round. After about 100 rounds, which took nine hours on a single graphics card, the search found an algorithm we call TWIST. It keeps the structure of the traditional method, but smooths the map with a better filter, adds a second-order correction from perturbation theory, and solves for the motions in two passes. Every step is written out, so we can see why it works.

On independent simulated catalogs, TWIST shrank the error bars on the ruler by 8 to 14% compared with the traditional method. Future DESI releases will have more galaxies in the same volume, and in denser simulated samples the gain reaches 25%.

## A closer look at dark energy and neutrinos

We then applied TWIST to luminous red galaxies, a bright type that can be seen at great distances, from DESI's first data release. It tightened the measurements by up to 15%. Both TWIST and the neural network approach bring the results closer to ΛCDM, the standard model of cosmology, than the traditional method does, giving us more insight into the nature of dark energy and the mass of the neutrino. To our knowledge, these are the first constraints on cosmological parameters from AI-based BAO reconstruction.

## Rebuilding the whole map

I led [the study of both field-level methods](https://arxiv.org/abs/2603.15732), again on simulated DESI catalogs. For luminous red galaxies, simulate-and-adjust improved the measurement of the ruler by 26% over the traditional method, and the neural network improved it by 35%. For a denser sample of nearby bright galaxies, the gain reached 46%.

We repeated the whole analysis on 1,000 simulated catalogs to check that our error bars mean what they say. They do, even when we start from the wrong amount of matter in the Universe.

DESI's growing maps are the perfect place to use all three methods. Rebuilding the early Universe is also the first step toward [a digital twin of our own](/projects/multimodal_cosmos/).

{% capture cap %}How the evolutionary search found TWIST. Each step up is a new best version of the reconstruction code, proposed by an LLM, that keeps more information about the cosmic ruler (higher is better). The dashed line is the traditional method. Figure 1 of [Zang, Bayer and Münchmeyer (2026)](https://arxiv.org/abs/2612.36655).{% endcapture %}
{% include fig.html image="twist_evolution_fig" plate=true wide=true caption=cap alt="Step plot of the score of the best reconstruction code against generation, from 0 to 100. It starts at a dashed line for the traditional method, jumps up twice, then creeps up to a point labeled TWIST." %}
