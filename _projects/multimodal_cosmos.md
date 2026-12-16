---
layout: project
title: "DESIgning the Multimodal Cosmos"
description: "A digital twin of part of our Universe, grown from real DESI galaxies and tested against observations it was never shown."
importance: 1
image: multimodal_cosmos
lead: multimodal_cosmos_fig
plate: true
lead_alt: "Flow chart. At the top, a scatter of DESI galaxies leads by neural inference to a map of initial density in black, red and white. Nonlinear gravitational evolution then leads to three maps at the bottom: CMB lensing, galaxy weak lensing and a kSZ velocity template."
lead_caption: "How the digital twin is made, shown for one 15 by 6 degree patch of sky. Top: the galaxies DESI observed, and the early matter density that a neural network infers from them. Gravity then runs forward, and the result predicts three things we can check: lensing of the cosmic microwave background, lensing of galaxies, and the motions behind the kSZ effect. Figure 1 of [Bayer et al. (2026)](https://arxiv.org/abs/2612.13687)."
header:
  teaser: /assets/img/projects/multimodal_cosmos.jpg
facts:
  year: "2026"
  data: "Real data: DESI DR1 galaxies, checked against Planck, ACT and HSC"
people:
  - {role: "Led by", name: "Adrian E. Bayer"}
  - {role: "With", name: "Daniel J. Eisenstein and Liam Parker"}
  - {role: "LiFT reconstruction led by", name: "Liam Parker, with Uroš Seljak, Adrian E. Bayer, Richard Feder and David Valcin"}
papers:
  - title: "DESIgning the Multimodal Cosmos: constrained realization of CMB lensing, galaxy weak lensing, and kSZ from neural reconstruction of DESI DR1 LRGs"
    authors: "Adrian E. Bayer, Daniel J. Eisenstein, Liam Parker"
    year: "2026"
    url: https://arxiv.org/abs/2612.13687
  - title: "Field-Level Baryon Acoustic Oscillation Reconstruction of the DESI DR1 Luminous Red Galaxies with Linear Field Transformer (LiFT)"
    authors: "Liam Parker, Uroš Seljak, Adrian E. Bayer, Richard Feder, David Valcin"
    year: "2026"
    url: https://arxiv.org/abs/2609.14862
---

With Daniel Eisenstein and Liam Parker, I built a digital twin of part of our Universe: a simulation whose large structures sit where the real ones do. It starts from galaxies mapped by the Dark Energy Spectroscopic Instrument (DESI), estimates the early Universe they grew from, and lets gravity run forward again. It is the first simulation of this kind based on DESI's observations, and [its predictions show up in data it was never given](https://arxiv.org/abs/2612.13687).

## Rewinding DESI's galaxies, then pressing play

A neural network, the Linear Field Transformer (LiFT), [estimates the early matter density from DESI's luminous red galaxies](https://arxiv.org/abs/2609.14862), which are bright galaxies that can be seen from far away. Liam, a graduate student at UC Berkeley whom I co-supervise with Uroš Seljak, led its development. The network learned from simulated galaxies, where the right answer is known, and was then applied to DESI's first data release. I used its output to start a gravity simulation, which predicts where matter gathers, including dark matter, and how it moves.

## Checking the twin against the real sky

**Lensing of the oldest light.** The cosmic microwave background (CMB) is light left over from the early Universe, bent slightly by the gravity of matter along the way. We detect our predicted matter in maps of this bending, at 16.0 sigma with the Planck satellite and 19.3 sigma with the Atacama Cosmology Telescope (ACT). Sigma measures how far a signal stands above what noise and chance would produce, so a bigger number is more convincing.

**Lensing of galaxies.** Matter also slightly distorts the shapes of galaxies behind it, which is called weak lensing. We used galaxy shapes from the Hyper Suprime-Cam (HSC) survey, split into four groups by distance, and the combined detection is 28.1 sigma.

**Moving gas.** Gas moving toward us makes the CMB behind it look slightly hotter, and gas moving away makes it look cooler. This is the kinetic Sunyaev-Zel'dovich (kSZ) effect. Using our predicted velocities for 825,580 DESI galaxies, we detect it at 10.4 sigma in temperature maps that combine ACT and Planck data.

To our knowledge, the CMB lensing and kSZ detections are the strongest reported from a simulation tied to a separate galaxy survey, and the weak lensing detection is the first of its kind.

## How closely the maps match

A correlation of 1 means two maps match perfectly, and 0 means no match. On the scales we use for comparison, the twin reaches about 0.15 with Planck, 0.27 with ACT, and 0.26 to 0.28 with the two most distant HSC groups. The nearest group shows no detection, because most of the matter lensing it lies outside our reconstruction. Simulations suggest that limited coverage and sparse galaxies can explain much of the gap from 1, and noise widens it.

## What comes next for the digital twin

This is the first version, built from one type of galaxy in DESI's first data release. Future releases will cover more of the sky, and adding DESI's other galaxies will let us extend the twin both closer to home and further back in time. Denser maps of galaxies will sharpen its finer details.

The reconstruction can grow too. So far it uses galaxies alone. Next, we can bring lensing and velocity measurements into it and infer the early Universe and its cosmology together, then evolve the gas as well as the dark matter. The goal is one simulated history that connects the galaxies, matter, motions and gas we observe.
