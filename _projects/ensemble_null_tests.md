---
layout: project
title: "Ensemble Null Tests"
description: "Checking whether data behave as expected by comparing whole collections of measurements, from the early Universe to nearby stars and human cells."
importance: 2
image: ensemble_null_tests
lead: ensemble_null_tests_fig1
plate: true
lead_alt: "Diagram with three rows, for CMB maps, Gaia stars and CRISPR cells. Each row shows the observations, the comparison built from them, and a plot of the measurements with data in gold and reference in gray. All three rows lead to one list of ensemble tests: PQMass, Hotelling, KS chi-squared, Fisher chi-squared and bespoke tests."
lead_caption: "One method, three kinds of data. Top: pairs of simulated CMB maps are subtracted from each other. Middle: real stars are compared with a copy whose inward and outward motions are reversed. Bottom: cells with cutting guides are compared with control cells. Each cell is a drawing of one measured cell, and is not a microscope image: its size, its blue brightness (DNA) and its number of pink dots (spots that mark a response to DNA damage) follow the measurements. The examples were picked to show the difference. Adapted from Figure 1 of [Bayer & Spergel (2026)](https://arxiv.org/abs/2610.40167). Gaia data: ESA/Gaia/DPAC. CRISPR data: [Funk et al. (2022)](https://doi.org/10.1016/j.cell.2022.10.017)."
header:
  teaser: /assets/img/projects/ensemble_null_tests.jpg
facts:
  year: "2026"
  data: "Simulated maps of the cosmic microwave background; real data from the Gaia satellite and a CRISPR experiment"
people:
  - {role: "Led by", name: "Adrian E. Bayer"}
  - {role: "With", name: "David N. Spergel"}
  - {role: "Supported by", name: "Simons Foundation and the National Science Foundation (IAIFI)"}
papers:
  - title: "Beyond χ²: Ensemble null tests for reliable scientific discovery"
    authors: "Adrian E. Bayer and David N. Spergel"
    year: "2026"
    url: https://arxiv.org/abs/2610.40167
---

Before you trust a kitchen scale, you check that it reads zero when empty. Scientists do the same with a null test: a comparison where the answer should be nothing, so anything that shows up is a warning.

The result is often boiled down to one score, called chi-squared, for how far the data sit from expectation. David Spergel and I show that [comparing whole collections of measurements](https://arxiv.org/abs/2610.40167) can catch problems that a single score hides. We call these ensemble null tests. Our main tool is PQMass, which Pablo Lemos and colleagues [first developed to assess generative AI models](https://arxiv.org/abs/2402.04355). It divides the possible measurements into regions and checks that each region holds its expected share of the data.

## Errors in simulated maps of the early Universe

The cosmic microwave background (CMB) is light left over from the early Universe. To check their maps of it, astronomers split the data in two and subtract one half from the other. The sky cancels, and only noise should remain.

Using simplified simulations, we made sets of 100 such difference maps, added one of six kinds of error, and compared them with clean sets. PQMass was sensitive to all six. A test of averages missed an error that changed the spread of the data but hardly its average, and two chi-squared tests responded weakly to errors that made the maps quieter than they should be.

Averaging the maps before testing them can hide a lot. The errors we added vary from map to map. To catch them half the time, a chi-squared test on the averaged map needed them to be up to eight times stronger than PQMass did. Averaging can still help when an error is the same in every map.

PQMass did not win everywhere. With only 20 maps, one chi-squared test beat it on two of the six errors, and some other methods that compare whole collections did about as well.

## A lopsided pattern in the motions of nearby stars

Next, real data: stars within about 650 light-years of the Sun, measured by the Gaia satellite. If our Galaxy were perfectly symmetric and settled, stars moving toward its center would mirror those moving away. So we compared the stars with a copy in which every inward or outward motion is reversed.

We knew the two should differ, because some stars belong to "moving groups" that travel at similar velocities. That makes this a good exam. PQMass, told nothing about the groups, came close to the sensitivity of a search that was told which velocities to look at. Other tests without that information needed more stars, and two standard ones cannot see this kind of difference by design.

## Mismatched controls in a CRISPR experiment

The last example uses real measurements of human cells from [a CRISPR experiment by Funk and colleagues](https://doi.org/10.1016/j.cell.2022.10.017). CRISPR disrupts genes by cutting DNA at a place chosen by a short RNA molecule, called a guide. Control cells get guides that lead to no cut, so a cell's reaction to being cut could be mistaken for the effect of losing a gene.

We compared these controls with cells whose guides do cut, but away from any gene the cells use. If cutting had no effect of its own, we would expect the two groups to look alike. PQMass found a mismatch and showed where it lies: more of the cells with cutting guides have spots that mark a response to DNA damage. It needed about 11 guides per group to see this half the time, against 54 for a test that reduces each guide's cells to their median, or middle, value.

Comparing averages did about as well here, and a test we then built around the spots needed only about seven guides. The two groups also differ in other ways, so we cannot blame cutting alone.

## Why one method for three fields matters

Sky maps, stars and cells have little in common, yet one method worked on all three without being told what to expect. A check that helps a telescope can help a biology lab too. No single test is always best, and one built for a known problem can still win. Our advice is to keep the individual measurements and compare them all, because the next problem may be one nobody thought to look for.
