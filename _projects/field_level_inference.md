---
layout: project
title: "Optimal and Robust Cosmology"
description: "Using whole maps of the Universe instead of short summaries, and testing when the answers can be trusted."
importance: 5
banner: matter
image: field_level_inference
lead: field_level_inference_fig
plate: true
lead_wide: true
lead_alt: "Two rows of seven maps, one column for each simulation code: Gadget, Abacus, CUBEP3M, Enzo, Gizmo, PKDGrav and Ramses. Every map shows nearly the same web of green and blue filaments around a bright yellow cluster."
lead_caption: "The same universe, simulated with seven widely used codes. Top: one slice of the matter in each. Bottom: a closer look at the area in the white box. From Figure 2 of [Bayer et al. (2025)](https://arxiv.org/abs/2505.13620)."
header:
  teaser: /assets/img/projects/field_level_inference.jpg
year: "2022–2026"
with: "Carmen Embil Villagra, Liam Parker, Francisco Villaescusa-Navarro, Chirag Modi, Arnab Lahiry, Malika Golshan, Justine Zeghal, Adriaan J. Duivenvoorden, William R. Coulton, Alina Sabyr, Blake D. Sherwin, Anthony Challinor, J. Colin Hill, Nicholas Battaglia, Uroš Seljak, Richard Feder, David Valcin, Kristen Surrao, Alexandre E. Adler, Nadia Dachlythra, Susanna Azzoni, Ben Horowitz, Sammy Sharief, Romain Teyssier, Lehman H. Garrison, Laurence Perreault-Levasseur, Greg L. Bryan, Marco Gatti, Eli Visbal, Denise Lanzieri, François Lanusse, Alexandre Boucaud, Gilles Louppe, Eric Aubourg, Simone Ferraro and the LSST Dark Energy Science Collaboration"
papers:
  - title: "Field-level inference under pressure: the information content of the thermal Sunyaev-Zel'dovich field"
    authors: "Carmen Embil Villagra, Adrian E. Bayer, William R. Coulton, Alina Sabyr, Francisco Villaescusa-Navarro, Blake D. Sherwin, Anthony Challinor, J. Colin Hill, Nicholas Battaglia"
    year: "2026"
    url: https://arxiv.org/abs/2610.40617
  - title: "Field-Level Baryon Acoustic Oscillation Reconstruction of the DESI DR1 Luminous Red Galaxies with Linear Field Transformer (LiFT)"
    authors: "Liam Parker, Uroš Seljak, Adrian E. Bayer, Richard Feder, David Valcin"
    year: "2026"
    url: https://arxiv.org/abs/2609.14862
  - title: "Robust CMB B-mode analysis with Needlet-ILC and simulation-based inference"
    authors: "Adriaan J. Duivenvoorden, Kristen Surrao, Adrian E. Bayer, Alexandre E. Adler, Nadia Dachlythra, Susanna Azzoni, J. Colin Hill"
    year: "2025"
    url: https://arxiv.org/abs/2512.16869
  - title: "jFoF: GPU Cluster Finding with Gradient Propagation"
    authors: "Benjamin Horowitz, Adrian E. Bayer"
    year: "2025"
    url: https://arxiv.org/abs/2510.26851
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

A map of galaxies holds more detail than the few curves we usually boil it down to. I work on using the whole map ("optimal") and on checking that the answer can be trusted ("robust"). The finest details carry extra information, and my work is about using them safely.

## Keeping the whole map

Most analyses reduce a map to its power spectrum, which records how clumpy the Universe is on each scale. That works well on large scales. On small scales, gravity has pulled matter into a cosmic web of clusters, filaments and voids, and the power spectrum can miss some of that.

Field-level inference ("field" is a physicist's word for a map) works with the map itself. One way, simulate-and-adjust, is to guess how the Universe began, simulate it forward, and adjust the guess until it matches the observed map. Another is to train a neural network on simulated universes to go straight from map to answer.

## From method to measurement

One payoff is [a sharper cosmic ruler](/projects/field_level_bao/) for measuring how the Universe expands. Liam Parker, a graduate student I co-supervise, led [its application to galaxies from the Dark Energy Spectroscopic Instrument (DESI)](https://arxiv.org/abs/2609.14862). To our knowledge, it is the first time a neural network has done this with data from such a survey. Compared with DESI's standard analysis of the same galaxies, error bars on the distance scale shrank by 13%, 24% and 30% in three slices of the survey, from near to far. The same approach is the starting point for [a digital twin of our Universe](/projects/multimodal_cosmos/), a simulation made to match the structures we observe.

## Exploring many possible beginnings

Simulate-and-adjust has an unknown for every point in the map, and a modern survey needs a hundred million or more. To explore the possible answers faster, I led [a test of Microcanonical Langevin Monte Carlo](https://arxiv.org/abs/2307.09504), a recent method for this kind of search. On simulated dark matter maps with about 260,000 unknowns, it was over ten times more efficient than the standard method, and its lead grew with map size.

Galaxy motions can help too. In simulations that used clumps of dark matter as stand-ins for galaxies, I showed that [using their velocities as well as their positions](https://arxiv.org/abs/2210.15649) gives a much better picture of the early Universe when there are few objects to go on.

Together with Ben Horowitz, I developed [jFoF](https://arxiv.org/abs/2510.26851), a code that finds these clumps, called halos, on graphics processors. In tests, it used up to about ten times fewer computing hours than a standard code on ordinary processors, and it found nearly the same halos. It can also estimate how the halos would respond to a small change in the simulation, which helps when searching for the simulated universe that best matches the real one. The [code is public](https://github.com/bhorowitz/jFOF).

## Answers you can trust

A network trained on simulations also learns their quirks. I led [the first map-level comparison of widely used gravity simulation codes](https://arxiv.org/abs/2505.13620), which showed where they agree and traced the differences to small-scale detail. Smoothing that detail away brings the codes back into agreement, which gives a simple recipe for answers we can trust.

## What the networks look at

Arnab Lahiry, then an undergraduate, led a study of [which parts of the cosmic web a network relies on](https://arxiv.org/abs/2504.17839). Dense regions carried the most information per pixel, while deep voids contributed a lot, partly because they are so large. Removing the smallest scales or the densest regions cost little, so we can leave out the parts that are hardest to simulate and keep nearly all of the information.

Malika Golshan, also then an undergraduate, led a study of [what a network learns about neutrino mass](https://arxiv.org/abs/2410.00914). Neutrinos are very light particles whose mass slows the growth of cosmic structure. We used simulated lensing maps, which show how matter bends the light of distant galaxies. The network can tell a universe with massive neutrinos from one without, and it pays most attention to the densest and the emptiest regions. Most of what it uses is also in the power spectrum, which tells us how much the simpler measurement already captures.

## Islands and coastlines in hot gas

Clusters of galaxies are full of hot gas, which gives the oldest light in the Universe a small kick of energy as it passes through. This is the thermal Sunyaev-Zel'dovich effect. Carmen Embil Villagra, a graduate student at Cambridge whom I co-supervised with William Coulton, led [the first analysis that reads entire maps of this effect with a neural network](https://arxiv.org/abs/2610.40617), using 10,000 simulated maps.

We also measured simple shapes. Picture the map as a landscape and flood it, so that only the high ground stays dry. Then measure the area of the islands, the length of their coastlines, and the number of islands minus the number of lakes inside them. With the noise expected for the Simons Observatory, these shapes and the power spectrum together matched the network. That is good news: much of what the maps can tell us is captured by simple measurements that we understand.

{% capture cap %}How the comparison works. Each simulated map is summarized in one of two ways: by simple statistics (top) or by a neural network (bottom). Both summaries then go through the same steps to give the range of likely answers. Figure 1 of [Embil Villagra et al. (2026)](https://arxiv.org/abs/2610.40617).{% endcapture %}
{% include fig.html image="tsz_field_level_fig" plate=true wide=true caption=cap alt="Flow chart. A simulated tSZ map goes either to summary statistics or to a ResNet-18 neural network, then through a compressor and a conditional neural spline flow to a posterior for the cosmological parameters. Both parts are trained together." %}

## Letting simulations do the statistics

For a whole map, the probability of the data is often too complicated to write down. Simulation-based inference learns it from simulated examples. Justine Zeghal led [a benchmark on simplified lensing maps](https://arxiv.org/abs/2409.17975), to which I contributed. Learning from examples gave the same answers as a direct calculation, and needed at most 101,000 simulations, compared with 630,000 for a direct method.

I also worked on [an application to the cosmic microwave background](https://arxiv.org/abs/2512.16869), the oldest light in the Universe, led by Adriaan Duivenvoorden. The target is a faint pattern in how the light waves vibrate (their polarization). Gravitational waves from the early Universe may have left it there, and emission from our own Galaxy can hide it. In our tests, the method recovered the right signal for every model of that emission we tried.

To cut costs, we also [train on cheap simulations first](/projects/fast_pretrained_model/).
