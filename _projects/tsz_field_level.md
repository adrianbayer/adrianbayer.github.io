---
layout: project
title: "Field-Level Inference Under Pressure"
description: "Getting more cosmology out of maps of hot gas, with neural networks and with simple measurements of shape."
importance: 4
banner: tsz
image: tsz_field_level
lead: tsz_field_level_fig
plate: true
lead_alt: "Flow chart. A simulated tSZ map goes either to summary statistics or to a ResNet-18 neural network, then through a compressor and a conditional neural spline flow to a posterior for the cosmological parameters. Both parts are trained together."
lead_caption: "How the comparison works. Each simulated map is summarized in one of two ways: by simple statistics (top) or by a neural network (bottom). Both summaries then go through the same steps to give the range of likely answers. Figure 1 of [Embil Villagra et al. (2026)](https://arxiv.org/abs/2610.40617)."
header:
  teaser: /assets/img/projects/tsz_field_level.jpg
year: "2026"
with: "Carmen Embil Villagra, William R. Coulton, Alina Sabyr, Francisco Villaescusa-Navarro, Blake D. Sherwin, Anthony Challinor, J. Colin Hill and Nicholas Battaglia"
papers:
  - title: "Field-level inference under pressure: the information content of the thermal Sunyaev-Zel'dovich field"
    authors: "Carmen Embil Villagra, Adrian E. Bayer, William R. Coulton, Alina Sabyr, Francisco Villaescusa-Navarro, Blake D. Sherwin, Anthony Challinor, J. Colin Hill, Nicholas Battaglia"
    year: "2026"
    url: https://arxiv.org/abs/2610.40617
---

Clusters of galaxies leave a faint mark on the oldest light in the Universe, and maps of that mark tell us about the Universe as a whole. We carried out [the first analysis that reads the entire map with a neural network](https://arxiv.org/abs/2610.40617), and compared it with simpler statistics that are easier to interpret. Both pick up information that the usual statistic misses. Carmen Embil Villagra, a graduate student at Cambridge whom I co-supervised with William Coulton, led the work.

## Hot gas gives old light a kick

The cosmic microwave background is light left over from the young Universe. On its way to us, some of it passes through clusters of galaxies, which are full of hot gas. Electrons in the gas hand the light some energy and change its colors slightly, in a recognizable pattern. This is the thermal Sunyaev-Zel'dovich effect. Its strength follows the pressure of the gas, which explains the title. The number of clusters depends on how much matter there is and how strongly it clumps, so the maps tell us about both.

## Islands, coastlines, and lakes

Picture the map as a landscape and flood it, so that only the high ground stays dry. Minkowski functionals are three measurements of what is left: the area of the islands, the length of their coastlines, and the number of islands minus the number of lakes inside them. We repeat this for 100 water levels. The more common statistic, the power spectrum, records how strongly a map varies on each scale, and it misses much of the information in a map this spotty.

## A network and simple shapes, side by side

Reading the whole map, with no statistic chosen in advance, is called field-level inference. To our knowledge, this is the first time it has been done for this effect. We used 10,000 simulated maps, varying the uncertain gas physics along with the cosmology.

Without noise, the network generally gave the tightest answers, especially for the amount of dark matter. With the noise expected for the Simons Observatory, a set of telescopes in Chile, the Minkowski functionals and the power spectrum together matched it, both for the amount of dark matter and for how strongly matter clumps. That is good news: much of what these maps can tell us is captured by simple measurements that we understand.

## Getting ready for the real sky

This work prepares us for the maps that the Simons Observatory is making now. It shows how much information is there to be found, and which tools can find it. Next, we will take both approaches to more detailed simulations and then to the sky itself.
