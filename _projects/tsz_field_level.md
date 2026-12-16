---
layout: project
title: "Field-Level Inference Under Pressure"
description: "On clean simulated maps of hot gas, a neural network beats simple statistics. With realistic noise, the best combination of simple statistics does about as well."
importance: 4
image: tsz_field_level
lead: tsz_field_level_fig
plate: true
lead_alt: "Flow chart. A simulated tSZ map goes either to summary statistics or to a ResNet-18 neural network, then through a compressor and a conditional neural spline flow to a posterior for the cosmological parameters. Both parts are trained together."
lead_caption: "How the comparison works. Each simulated map is summarized in one of two ways: by simple statistics (top) or by a neural network (bottom). Both summaries then go through the same steps to give the range of likely answers. Figure 1 of [Embil Villagra et al. (2026)](https://arxiv.org/abs/2610.40617)."
header:
  teaser: /assets/img/projects/tsz_field_level.jpg
facts:
  year: "2026"
  data: "Simulations: 10,000 maps of hot gas in galaxy groups and clusters"
people:
  - {role: "Led by", name: "Carmen Embil Villagra (University of Cambridge)"}
  - {role: "Co-supervised with", name: "William R. Coulton (University of Oxford)"}
  - {role: "With", name: "Alina Sabyr, Francisco Villaescusa-Navarro, Blake D. Sherwin, Anthony Challinor, J. Colin Hill and Nicholas Battaglia"}
  - {role: "Supported by", name: "Wolfson College-CDT Studentship for Women in the Physical Sciences, Cambridge International Trust, National Science Foundation (through IAIFI), STFC, Royal Society and NASA"}
papers:
  - title: "Field-level inference under pressure: the information content of the thermal Sunyaev-Zel'dovich field"
    authors: "Carmen Embil Villagra, Adrian E. Bayer, William R. Coulton, Alina Sabyr, Francisco Villaescusa-Navarro, Blake D. Sherwin, Anthony Challinor, J. Colin Hill, Nicholas Battaglia"
    year: "2026"
    url: https://arxiv.org/abs/2610.40617
---

Clusters of galaxies leave a faint mark on the oldest light in the Universe, and maps of that mark tell us about the Universe as a whole. We compared a neural network that reads the entire map with simpler statistics that are easier to interpret. On clean simulated maps, the network wins. With realistic noise, [the best combination of simple statistics does about as well](https://arxiv.org/abs/2610.40617). Carmen Embil Villagra, a graduate student at Cambridge whom I co-supervised with William Coulton, led the work.

## Hot gas gives old light a kick

The cosmic microwave background is light left over from the young Universe. On its way to us, some of it passes through clusters of galaxies, which are full of hot gas. Electrons in the gas hand the light some energy and change its colors slightly, in a recognizable pattern. This is the thermal Sunyaev-Zel'dovich effect. Its strength follows the pressure of the gas, which explains the title. The number of clusters depends on how much matter there is and how strongly it clumps, so the maps tell us about both.

## Islands, coastlines, and lakes

Picture the map as a landscape and flood it, so that only the high ground stays dry. Minkowski functionals are three measurements of what is left: the area of the islands, the length of their coastlines, and the number of islands minus the number of lakes inside them. We repeat this for 100 water levels. The more common statistic, the power spectrum, records how strongly a map varies on each scale, and it misses much of the information in a map this spotty.

## The network wins until the noise arrives

Reading the whole map, with no statistic chosen in advance, is called field-level inference. To our knowledge, nobody had done it for this effect before. We used 10,000 simulated maps, varying the uncertain gas physics along with the cosmology.

Without noise, the network generally gave the tightest answers, especially for the amount of dark matter. We then added the noise expected for the Simons Observatory, a set of telescopes in Chile, and every method got worse. The power spectrum on its own was still clearly weaker than the network. Put together with the Minkowski functionals, though, it matched the network on the amount of dark matter and on how strongly matter clumps. The network stayed slightly ahead on how steeply the gas pressure falls toward the edge of a cluster.

## What real maps will add

All of this comes from simulations, and simple ones. Our clusters are perfectly round and scattered at random. Real ones are messier, which could matter for statistics built on shape. Our noise model also leaves out the link between this signal and the infrared glow of distant galaxies. And no method could pin down the overall strength of the gas pressure. We built the network as a yardstick for how much the maps contain, and more realistic simulations are the next test.
