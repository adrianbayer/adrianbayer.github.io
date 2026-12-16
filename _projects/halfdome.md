---
layout: project
title: "HalfDome: Multi-Survey Simulations"
description: "Large public simulations of the whole sky, made so that different cosmological surveys can be analyzed together."
importance: 6
image: halfdome
lead: halfdome_fig
plate: true
lead_alt: "Four oval full-sky maps in red and blue: matter density, halo density, mass sheet and velocity sheet. The patterns in the first three line up; the velocity pattern is smoother."
lead_caption: "Full-sky maps from one HalfDome simulation, in a thin shell seen as it was about 8 billion years ago (redshift 1). Top: the density of matter, from a sample of the particles, and the density of halos. Bottom: the density of all the matter, and how fast it moves toward or away from us. Figure 2 of [Bayer, Zhong et al. (2024)](https://arxiv.org/abs/2407.17462)."
header:
  teaser: /assets/img/projects/halfdome.jpg
facts:
  year: "2024–2025"
  data: "Simulations: 12 full-sky runs, 300 TB, publicly available"
people:
  - {role: "Led by", name: "Adrian E. Bayer and Yici Zhong (co-first authors)"}
  - {role: "With", name: "Zack Li, Joseph DeRose, Yu Feng and Jia Liu"}
  - {role: "Box-size study led by", name: "Akira Tokiwa"}
  - {role: "GPU halo finder led by", name: "Ben Horowitz"}
  - {role: "Supported by", name: "JSPS KAKENHI and MEXT, with computing at NERSC, TACC and the supercomputer Fugaku"}
papers:
  - title: "The HalfDome Multi-Survey Cosmological Simulations: N-body Simulations"
    authors: "Adrian E. Bayer, Yici Zhong, Zack Li, Joseph DeRose, Yu Feng, Jia Liu"
    year: "2024"
    url: https://arxiv.org/abs/2407.17462
  - title: "Impact of Simulation Box Size for Weak Lensing: Replication and Super-Sample Effects"
    authors: "Akira Tokiwa, Adrian E. Bayer, Joaquin Armijo, Jia Liu, Ryo Terasawa, Leander Thiele, Marcelo Alvarez, Linda Blot, Masahiro Takada"
    year: "2025"
    url: https://arxiv.org/abs/2511.20423
  - title: "jFoF: GPU Cluster Finding with Gradient Propagation"
    authors: "Benjamin Horowitz, Adrian E. Bayer"
    year: "2025"
    url: https://arxiv.org/abs/2510.26851
---

HalfDome is a set of very large simulations of the whole sky, made so that different kinds of survey can be studied together. Yici Zhong and I led [the first HalfDome simulations](https://arxiv.org/abs/2407.17462), and the data are public.

## One simulated sky for many telescopes

Some telescopes chart galaxies, some measure how the gravity of matter bends light (weak lensing), and some study the cosmic microwave background (CMB), the oldest light we can see. They all look at the same Universe, so their maps are connected, and combining them teaches us more than studying each one alone. To practice that, we need simulated maps that share one underlying universe, and HalfDome provides that foundation.

We designed it for galaxy surveys such as DESI, Euclid, SPHEREx, Roman and the Rubin Observatory's LSST, and for CMB surveys such as the Simons Observatory. I also lead two groups in the Simons Observatory, which maps the CMB from Chile's Atacama Desert. One is the Foreground / Sky Modeling Working Group, which makes realistic simulated skies for the survey, and the other is the AI Initiative.

## 232 billion particles per simulation

Each simulation follows about 232 billion particles of dark matter (6144³) in a cube about 18 billion light-years across today. From it we make a map of the whole sky, looking back about 12 billion years, and a catalog of halos, the dense clumps of dark matter where galaxies form.

The first public release holds 300 terabytes: 11 simulations of the same model universe with different random starting points, plus one with altered initial conditions for testing theories of the very early Universe. The [HalfDome website](https://halfdomesims.github.io) explains how to get the data.

These simulations follow gravity alone, so galaxies and gas have to be added on top. They also treat neutrinos, which are very light particles, as having no mass at all. On the scales they are built for, the clustering of matter agrees with an independent prediction to within 4%.

## Why the box has to be big

It is cheaper to build a sky by repeating copies of a small box. Akira Tokiwa led [a study of what that does to simulated lensing maps](https://arxiv.org/abs/2511.20423), comparing HalfDome with boxes six times smaller on each side. The copies leave a kaleidoscope pattern on the sky. Away from the repeats, the average signal is still right to about 1%, but its variance, a measure of its natural scatter, is off by 10 to 30%, because a small box leaves out the largest structures. We need that scatter to know how far to trust a measurement.

HalfDome has to repeat its own box too, about 2.6 times in each direction, to reach its most distant shells. That is far less than a small box would need.

## Finding halos faster

Ben Horowitz led [jFoF, our code for finding halos on graphics processors](https://arxiv.org/abs/2510.26851). In tests, it used up to about ten times fewer computing hours than a standard code on ordinary processors, and it found nearly the same halos. It can also estimate how the halos would respond to a small change in the simulation, which helps when searching for the simulated universe that best matches the real one.

When we split a larger simulation into slabs, the speed advantage disappeared, so there is more to do. The halo catalogs in the first HalfDome release were made with an earlier method.
