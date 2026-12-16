---
layout: project
title: "Cosmic Neutrinos"
description: "How the structure of the Universe can weigh the neutrino, and which measurements really carry that information."
importance: 7
banner: matter
image: neutrino_mass
lead: neutrino_mass_fig
plate: true
lead_alt: "Two plots of power spectra for nodes, filaments, walls, voids and all matter, each beside a colored map of one slice of the simulation in which purple voids are surrounded by green walls, blue filaments and red nodes."
lead_caption: "The cosmic web of a simulated universe, sorted into nodes (red), filaments (blue), walls (green) and voids (purple). Right: one slice, about 1.5 billion light-years across, sorted with a finer (top) and a coarser (bottom) smoothing. Left: how strongly matter clusters in each part, compared with all the matter (black). Figure 1 of [Sunseri et al. (2025)](https://arxiv.org/abs/2503.11778)."
header:
  teaser: /assets/img/projects/neutrino_mass.jpg
year: "2020–2025"
with: "James Sunseri, Jia Liu, Francisco Villaescusa-Navarro, Arka Banerjee, Yu Feng, David N. Spergel, Alice Pisani, Christina D. Kreisch and others"
papers:
  - title: "A fast particle-mesh simulation of non-linear cosmological structure formation with massive neutrinos"
    authors: "Adrian E. Bayer, Arka Banerjee, Yu Feng"
    year: "2020"
    url: https://arxiv.org/abs/2007.13394
  - title: "Detecting Neutrino Mass by Combining Matter Clustering, Halos, and Voids"
    authors: "Adrian E. Bayer, Francisco Villaescusa-Navarro, Elena Massara, Jia Liu, David N. Spergel, Licia Verde, Benjamin D. Wandelt, Matteo Viel, Shirley Ho"
    year: "2021"
    url: https://arxiv.org/abs/2102.05049
  - title: "Beware of Fake νs: The Effect of Massive Neutrinos on the Nonlinear Evolution of Cosmic Structure"
    authors: "Adrian E. Bayer, Arka Banerjee, Uroš Seljak"
    year: "2021"
    url: https://arxiv.org/abs/2108.04215
  - title: "Significance of void shape: Neutrino mass from Voronoi void halos?"
    authors: "Adrian E. Bayer, Jia Liu, Christina D. Kreisch, Alice Pisani"
    year: "2024"
    url: https://arxiv.org/abs/2405.12302
  - title: "The Power of the Cosmic Web"
    authors: "James Sunseri, Adrian E. Bayer, Jia Liu"
    year: "2025"
    url: https://arxiv.org/abs/2503.11778
---

## Weighing a particle with the Universe

The largest structures in the Universe can tell us the mass of one of its lightest particles. Neutrinos are the most abundant particles known to have mass, and they move so fast that they stream out of small clumps of matter. That slows the growth of cosmic structure, and heavier neutrinos slow it more.

A Nobel Prize-winning discovery showed that neutrinos have mass, which the Standard Model, the main theory of particle physics, does not explain. How much mass is still unknown. In the laboratory, the KATRIN experiment puts one type, the electron antineutrino, [below 0.45 electronvolts](https://arxiv.org/abs/2406.13516) (90% confidence), where the electronvolt is the tiny unit physicists use for particle masses. The Dark Energy Spectroscopic Instrument (DESI) maps millions of galaxies, and its measurements, combined with light left over from the early Universe, put all three types together [below 0.064 electronvolts](https://arxiv.org/abs/2503.14744) (95% confidence). The second limit depends on our model of the cosmos: if dark energy, which drives the accelerating expansion of the Universe, can change with time, the limit loosens to 0.163. So it is worth knowing exactly which measurements carry the neutrino signal.

## Adding neutrinos to a fast simulation

I led the work that [added neutrinos to FastPM](https://arxiv.org/abs/2007.13394), a code that quickly simulates how matter clumps under gravity. We set the neutrinos' starting speeds in a regular pattern, which avoids much of the usual noise, and predicted how strongly matter clusters with an accuracy of about 1%. The code is public.

## Three measurements together

Using the Quijote simulations, I [combined the clustering of matter with counts of halos and voids](https://arxiv.org/abs/2102.05049). Halos are dense clumps of dark matter where galaxies form, and voids are large, nearly empty regions. Each responds to neutrinos differently, as the figure shows. In an idealized forecast, the three together would pin down the neutrino mass 43 times more tightly than clustering alone. That leaves out survey noise and the effects of gas, and assumes we can map all matter in 3D.

{% capture cap %}Forecast from simulations of the neutrino mass (vertical) against how clumpy the Universe is today (σ₈, horizontal). Each colored region shows what one measurement alone would allow: matter clustering (red), halo counts (blue) or void counts (green). They tilt at different angles, so together they allow only the small black region, enlarged in the inset. Negative masses are an artifact of the forecasting method. From Figure 6 of [Bayer et al. (2021)](https://arxiv.org/abs/2102.05049).{% endcapture %}
{% include fig.html image="neutrino_fisher" plate=true caption=cap alt="Plot of neutrino mass against σ₈ with long red, blue and green ellipses tilted at different angles, crossing at one point where a tiny black ellipse is enlarged in an inset." %}

## Beware of fake nus

Real telescopes cannot map all matter in 3D. So I [simulated "fake" universes](https://arxiv.org/abs/2108.04215) without massive neutrinos, tuned to mimic one that has them. (Physicists write the neutrino as the Greek letter nu.) On the scales we tested, the matter that galaxies trace looked almost identical in both, and weak lensing, the bending of light by matter, gave similar results. So at a single moment in cosmic history, the small-scale structure we can see through galaxies or lensing adds little about neutrino mass. A full 3D matter map can hold much more, which is where my forecast got its gain. The motions of galaxies also add information.

## Webs and misshapen voids

James Sunseri, a graduate student at Princeton whom I co-supervised with Jia Liu, led [a study of the cosmic web](https://arxiv.org/abs/2503.11778) that found the same pattern. We split simulated universes into nodes, filaments, walls and voids, and measured the clustering in each. For all matter, this made the neutrino mass forecast 20 to 80 times tighter than without the split, depending on how finely we drew the web. For the cold dark matter and ordinary matter that galaxies trace, it was 1.7 to 3.6 times tighter.

Voids can fool us too. In an earlier study by other researchers, halos inside simulated voids looked especially sensitive to neutrinos. I found that [the extra signal came from one misshapen void](https://arxiv.org/abs/2405.12302) out of 4,820. Sorting halos by how empty their surroundings are looks more promising, but it needs sharper simulations to confirm.

The mass limits at the top come from real measurements, and our own results here all come from simulations. They point toward combining different surveys, which is what our [HalfDome simulations](/projects/halfdome/) are for.
