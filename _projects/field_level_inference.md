---
layout: project
title: "Optimal and Robust Cosmology"
description: "Using whole maps of the Universe instead of short summaries, and testing when the answers can be trusted."
importance: 3
image: field_level_inference
lead: field_level_inference_fig
plate: true
lead_alt: "Five square maps in a row, in black, purple and orange: the galaxy field, three reconstructions labeled traditional, explicit field-level and implicit field-level, and the linear field. The reconstructions look more like the linear field from left to right."
lead_caption: "One slice of a simulated universe. Starting from the galaxies (far left), three methods try to recover the smooth early pattern of matter, called the linear field (far right): the traditional method, simulate-and-adjust (\"explicit\"), and a neural network (\"implicit\"). Each comes closer than the one before. Figure 2 of [Bayer et al. (2026)](https://arxiv.org/abs/2603.15732)."
header:
  teaser: /assets/img/projects/field_level_inference.jpg
facts:
  year: "2022–2026"
  data: "Real data from DESI for one result; simulations for the rest"
people:
  - {role: "Led by", name: "Adrian E. Bayer (BAO reconstruction, fast sampling, code comparison, velocities)"}
  - {role: "DESI application led by", name: "Liam Parker"}
  - {role: "Cosmic web study led by", name: "Arnab Lahiry"}
  - {role: "Neutrino study led by", name: "Malika Golshan"}
  - {role: "Inference benchmark led by", name: "Justine Zeghal, with the LSST Dark Energy Science Collaboration"}
  - {role: "Microwave background study led by", name: "Adriaan J. Duivenvoorden"}
  - {role: "With", name: "Uroš Seljak, Chirag Modi, Francisco Villaescusa-Navarro, Simone Ferraro, David Valcin, Shi-Fan Chen, Richard Feder and the other co-authors listed under each paper"}
papers:
  - title: "Field-Level Baryon Acoustic Oscillation Reconstruction of the DESI DR1 Luminous Red Galaxies with Linear Field Transformer (LiFT)"
    authors: "Liam Parker, Uroš Seljak, Adrian E. Bayer, Richard Feder, David Valcin"
    year: "2026"
    url: https://arxiv.org/abs/2609.14862
  - title: "Field-Level Inference from Galaxies: BAO Reconstruction"
    authors: "Adrian E. Bayer, Liam Parker, David Valcin, Shi-Fan Chen, Chirag Modi, Uroš Seljak"
    year: "2026"
    url: https://arxiv.org/abs/2603.15732
  - title: "Robust CMB B-mode analysis with Needlet-ILC and simulation-based inference"
    authors: "Adriaan J. Duivenvoorden, Kristen Surrao, Adrian E. Bayer, Alexandre E. Adler, Nadia Dachlythra, Susanna Azzoni, J. Colin Hill"
    year: "2025"
    url: https://arxiv.org/abs/2512.16869
  - title: "Field-Level Comparison and Robustness Analysis of Cosmological N-body Simulations"
    authors: "Adrian E. Bayer, Francisco Villaescusa-Navarro, Sammy Sharief, Romain Teyssier, Lehman H. Garrison, Laurence Perreault-Levasseur, Greg L. Bryan, Marco Gatti, Eli Visbal"
    year: "2025"
    url: https://arxiv.org/abs/2505.13620
  - title: "Interpreting Cosmological Information from Neural Networks in the Hydrodynamic Universe"
    authors: "Arnab Lahiry, Adrian E. Bayer, Francisco Villaescusa-Navarro"
    year: "2025"
    url: https://arxiv.org/abs/2504.17839
  - title: "Massive νs through the CNN lens: interpreting the field-level neutrino mass information in weak lensing"
    authors: "Malika Golshan, Adrian E. Bayer"
    year: "2024"
    url: https://arxiv.org/abs/2410.00914
  - title: "Simulation-Based Inference Benchmark for Weak Lensing Cosmology"
    authors: "Justine Zeghal, Denise Lanzieri, François Lanusse, Alexandre Boucaud, Gilles Louppe, Eric Aubourg, Adrian E. Bayer, The LSST Dark Energy Science Collaboration"
    year: "2024"
    url: https://arxiv.org/abs/2409.17975
  - title: "Field-Level Inference with Microcanonical Langevin Monte Carlo"
    authors: "Adrian E. Bayer, Uroš Seljak, Chirag Modi"
    year: "2023"
    url: https://arxiv.org/abs/2307.09504
  - title: "Joint velocity and density reconstruction of the Universe with nonlinear differentiable forward modeling"
    authors: "Adrian E. Bayer, Chirag Modi, Simone Ferraro"
    year: "2022"
    url: https://arxiv.org/abs/2210.15649
---

A map of galaxies holds more detail than the few curves we usually boil it down to. I work on using the whole map ("optimal") and on checking that the answer can be trusted ("robust"). The finest details carry extra information, and are also the hardest to simulate correctly.

## Keeping the whole map

Most analyses reduce a map to its power spectrum, which records how clumpy the Universe is on each scale. That works well on large scales. On small scales, gravity has pulled matter into a cosmic web of clusters, filaments and voids, and the power spectrum can miss some of that.

Field-level inference ("field" is a physicist's word for a map) works with the map itself. One way, simulate-and-adjust, is to guess how the Universe began, simulate it forward, and adjust the guess until it matches the observed map. Another is to train a neural network on simulated universes to go straight from map to answer.

## A sharper cosmic ruler, now with real data

Sound waves in the early Universe left a preferred distance between galaxies, known as baryon acoustic oscillations (BAO). We use it as a ruler to measure cosmic expansion. Gravity has since blurred the ruler by moving the galaxies, and undoing that motion is called reconstruction.

I led [a test of field-level reconstruction on 1,000 simulated galaxy catalogs](https://arxiv.org/abs/2603.15732). For luminous red galaxies, a bright type that can be mapped at great distances, error bars shrank by 29% to 35% with a neural network and by 17% to 26% with simulate-and-adjust, compared with the traditional method. The exact gain depends on the assumptions in the fit. The results held up when we assumed the wrong amount of matter. These catalogs left out complications of a real survey, such as its patchy coverage of the sky.

Liam Parker, a graduate student I co-supervise with Uroš Seljak, then led [the application to real galaxies from Data Release 1 of the Dark Energy Spectroscopic Instrument (DESI)](https://arxiv.org/abs/2609.14862), a survey that measures distances by splitting each galaxy's light into colors. To our knowledge, it is the first time a neural network has done this with real data from such a survey. In three slices of the survey, from near to far, error bars on the distance scale shrank by 13%, 24% and 30% compared with DESI's standard analysis of the same data. A second measurement, comparing distances along and across our line of sight, improved by 30% in the farthest slice but only 5% in the nearest.

The natural next step is DESI's later, larger data releases. If the gains hold there, they will tighten what we know about dark energy, the unknown cause of the Universe's accelerating expansion. The same method also provides the starting point for [a digital twin of our Universe](/projects/multimodal_cosmos/), a simulation made to match the structures we observe.

## Exploring many possible beginnings

Simulate-and-adjust has an unknown for every point in the map, and a modern survey needs a hundred million or more. To explore the possible answers faster, I led [a test of Microcanonical Langevin Monte Carlo](https://arxiv.org/abs/2307.09504), a method introduced by Jakob Robnik and Uroš Seljak. On simulated dark matter maps with about 260,000 unknowns, it was over ten times more efficient than the standard method, and its lead grew with map size.

Galaxy motions can help too. In simulations that used clumps of dark matter as stand-ins for galaxies, I showed that [adding their velocities to their positions](https://arxiv.org/abs/2210.15649) gives a much better picture of the early Universe when there are few objects to go on. The gain fades as the velocities get noisier.

## When simulations disagree

A network trained on simulations also learns their quirks. I led [the first map-level comparison of widely used gravity simulation codes](https://arxiv.org/abs/2505.13620). A network trained on one code did reasonably well on similar codes, and failed badly on codes that refine their grid only where matter is dense. Those mistakes were larger than the ones it made on a simulation that included gas. The culprit was small-scale detail. Blurring it away brought the codes back into agreement, at the price of less precise answers.

## What the networks look at

Arnab Lahiry, then an undergraduate, led a study of [which parts of the cosmic web a network relies on](https://arxiv.org/abs/2504.17839). In noise-free simulations, dense regions carried the most information per pixel, while deep voids contributed a lot, partly because they are so large. Removing the smallest scales or the densest regions cost little, so a careful analysis can leave out what is hardest to simulate.

Malika Golshan, also then an undergraduate, led a study of [what a network learns about neutrino mass](https://arxiv.org/abs/2410.00914). Neutrinos are very light particles whose mass slows the growth of cosmic structure. We used simulated lensing maps, which show how matter bends the light of distant galaxies. The network could tell a universe with massive neutrinos from one without, but once we removed the power-spectrum information it did little better than a coin toss in most cases. Here, the simple summary holds most of the information. Noise, which real maps always have, did the most harm to the information in empty regions.

## Letting simulations do the statistics

For a whole map, the probability of the data is often too complicated to write down. Simulation-based inference learns it from simulated examples. Justine Zeghal led [a benchmark on simplified lensing maps](https://arxiv.org/abs/2409.17975), to which I contributed. Learning from examples gave the same answers as a direct calculation, and needed at most 101,000 simulations, compared with 630,000 for the one direct method we tried.

I also worked on [an application to the cosmic microwave background](https://arxiv.org/abs/2512.16869), the oldest light in the Universe, led by Adriaan Duivenvoorden. The target is a faint pattern in how the light waves vibrate (their polarization). Gravitational waves from the early Universe may have left it there, and emission from our own Galaxy can hide it. On idealized simulated skies, the method recovered the right signal for every model of that emission we tried.

We also [train on cheap simulations first](/projects/fast_pretrained_model/) to cut costs, and apply the same tools to [maps of hot gas](/projects/tsz_field_level/).
