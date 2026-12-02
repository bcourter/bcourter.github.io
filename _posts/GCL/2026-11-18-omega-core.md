---
title: Gradient Control Laboratories releases Omega Core
layout: article
tags: SDF UGF Differentiable AI/ML GCL
published: false  # in review at /preview/omega-core/; remove this line (and delete preview/omega-core) at launch
---

On behalf of the team at [Gradient Control Laboratories](https://www.gradientcontrol.com), I'd like to celebrate the public launch of Omega Core, the heart of several applications, including OmegaAI, our LLM-accelerated, geometry-as-code research modeler.  

Here's a demo, inspired by one of our clients, [Digital Metal](https://www.digitalmetal.io/).  Everything, including the audio, is native Omega.

{% include extensions/omega.html id='casting' viewer='/assets/blog/omega-core/viewer' file='casting-demo.gsl' poster='/assets/blog/omega-core/casting-demo.png' play='hover' transport='true' fullscreen_scale='0.5' alt='Investment casting a drill bit on a printed tree, in captioned steps set to music' %}

<!--more-->

## Previously, on Omega

In February, I [made the case](/2026/02/07/geometry-as-code.html) that LLMs are likely to benefit from geometry-as-code, which, unlike most CAD scripting setups, has the property of not using an external kernel.  Our approach was crude: we pasted a language spec into the prompt, yet frontier models started drawing rockets, rovers, and an F1 steering wheel while I sat in the audience at NASA's Text-to-Spaceship symposium.  It made for a great demo.

Around that time we shifted focus to designing our language for LLMs instead of humans, which updated our priorities.  Omega was able to produce models comparable to other text-to-CAD tools when all we provided was an open loop.  Inspired by [text-to-cad](https://github.com/earthtojake/text-to-cad), we started generating images and sending them back using the tool feature of OpenRouter.  

Meanwhile, I was giving talks about how implicit signals could be useful to AI.  For example, if you know for every point roughly how far you are from a model and where it is, you also know how much two models interfere at those closest points.  What other signals could geometry-as-code provide as tools?  Maybe images weren't the most efficient form of feedback.

So we let the LLMs start asking questions.  Let's see where that has led.

## How's it been going?

Last time, Omega was a language, a viewer, and a prompt. Nine months later, it's holding up five applications:

* **An MES-integrated system for [Digital Metal](https://www.digitalmetal.io/)**, whose process we illustrate using Omega, above.
* Two applications for **[Elastium](https://elastium.io)**.
* **OmegaAI**, the agent behind last time's rockets, which we previewed in May and will update in the not-too-distant future.
* It's the implicit modeler in **[text-to-cad](https://github.com/earthtojake/text-to-cad)**, the apparent open source leader in LLM-driven CAD.
* **The lightweight viewer** that comes with omega-core, which you can install at the bottom of this post.

In these projects, we've been able to test ideas while giving the code some bake time.  By the end of the summer, most of the language features were complete, and it was time to scale up the modeling libraries and put the language features to good use.  Now it's banging out parts daily in production workflows and is ready for action.  

## What's in omega-core

We named our modeler Omega because Ω is the standard symbol for the domain of an engineering problem.  Our goal was to create a code-first representation that would model real parts, including both the shape and the material, possibly as they evolve over time.  

Our main design objective holds true for both humans and LLMs: to create the most elegant language for shape.  That language, GSL (the GCL Shape Language), represents the team's best effort to create a modern, concise environment for modeling parts.  On one hand, this approach fights Python, the apparent lowest common denominator for LLMs, but on the other, it's likely more efficient for what it achieves, which some might recognize as the metric of Kolmogorov complexity.  Similarly, unit gradient fields become the setting for our implicits, because while too uptight for graphics, they have exactly the complexity needed for CAD. 

Somewhere along the way, it became clear we were building something bigger: what I think is the best possible domain for world modeling.  Most of what gets called a world model these days predicts what the world looks like next. That's a fine thing to have, but an engineer can't sign it. An engineering world model has to answer questions, and the answers have to hold: where things are and how they move, what they're made of and how they were made, what happens when a number changes, and whether the parts still fit when it does. When geometry is code, every one of those is a question about the program, and the compiler can answer it.

So here's what we think belongs in a world-modeling CAD kernel:

1. **[Computational properties](#computational-properties).** Every shape carries what the compiler can compute about it: derivatives, a second distance, bounds, tolerances, and appearance.
2. **[Materials, coatings, and tolerances](#materials-coatings-and-tolerances).** The world is made of stuff, as it was made, not as it was drawn.
3. **[Interactivity](#interactivity).** People and models share the same world, and both get to move things in it.
4. **[Mechanical catalogs](#mechanical-catalogs).** Much of design, especially at the interfaces, is standardized.  LLMs can call out what they need without the extra research.
5. **[Tools](#tools).** A world model you can't check is a guess.

## Computational properties

A world model has to be asked things, not just looked at. In GSL, a shape is a number at every point in space, and the compiler can tell you a lot more about that number than its value. Here's everything a declaration carries:

* **`.dp`**, the gradient in space: the surface normal on the surface, and which way is out everywhere else.
* **`.dtime`**, the rate of change in time.
* **`.d(var)`**, the partial derivative with respect to any top-level variable: a slider, a dimension, or a tolerance. Derivatives chain, so `.dtime.dtime` is an acceleration.
* **`.tolerance`**, the limits of the feature.
* **`.second`**, the distance to the second-nearest surface, which can be used to find the medial axis and represent edges.
* **`.color` and `.material`**, what it looks like and what it's made of, down to the coats and the tool marks ([next section](#materials-coatings-and-tolerances)).
* **`.u` and `.v`**, a body's own surface frame, which finishes and textures follow.
* **`.detail` and `.detailSize`**, fine detail drawn only where it's big enough to see.
* **`.simple`**, a stand-in for the shape from far away, and the model you'd hand to a proof or an assembly.
* **`.box`**, where the shape lives. `shape.box = auto;` asks the compiler to work it out from the geometry, and other expressions can read it.

None of these is a feature bolted onto a kernel. They're all computed from the same program, as requested, as code.  Each property has its own rules for computation, and they scale well together.  

### Automatic differentiation

One of the best-known automatic computations is forward mode automatic differentiation.  The compiler differentiates the program. There are no finite differences, and nothing gets regenerated at a nudged value.  For example, we can compute velocity and acceleration: 

{% include extensions/omega.html id='kepler' viewer='/assets/blog/omega-core/viewer' file='kepler_planet.gsl' poster='/assets/blog/omega-core/kepler_planet.png' play='hover' transport='true' alt='A lumpy moon on an elliptical orbit around a planet, with velocity and acceleration arrows' %}

The orbit solves Kepler's equation with four Newton steps every frame. The arrows on the satellite are its velocity and its acceleration, `center.dtime` and `center.dtime.dtime`, read straight off the program. Nobody wrote the mechanics down for them, and the acceleration still points at the planet the whole way round, as Kepler's second law says it must. The moon's color is a derivative too: how fast its distance from the planet changes, blue while it closes in and red while it pulls away.

{% include extensions/omega.html id='sensitivity' viewer='/assets/blog/omega-core/viewer' file='sensitivity_map.gsl' poster='/assets/blog/omega-core/sensitivity_map.png' alt='A two-boss link shaded red and blue by how fast each point moves when the center distance changes' %}

The same operator works on any number in the model. Shade a part by its `.d()` with respect to a dimension, and you get a sensitivity map: every point on the surface colored by how fast it moves when that dimension changes.

### Second closest distance and edges

A field tells you the distance to the nearest surface. omega-core also tells you the distance to the second-nearest one, `.second`. Where the two agree, you're on a crease.

{% include extensions/omega.html id='edges' viewer='/assets/blog/omega-core/viewer' file='sphere_cube_torus.gsl' poster='/assets/blog/omega-core/sphere_cube_torus.png' alt='A sphere, a box, and a torus joined with a sharp union, their seams drawn as lines' %}

The sphere, cube, and torus here are joined with a sharp union, and the seams are picked out in black from nothing but the field and its second distance. The dot product of their two gradients says how squarely the surfaces meet, which keeps the line the same width at shallow creases and steep ones. There's no topology, no edge list, and no face IDs. An edge is just where two distances agree.

### Tolerance propagation

A tolerance is a number with a range. Put it on a slider with `@range`, and two things follow. Interval arithmetic evaluates the part over the whole band at once, so one evaluation answers for every part the drawing allows: a little fat, never thin. And `.d()` with respect to the tolerance says which way it pushes every surface, so you know which corner of the tolerance box is the worst before you've visited any of them. The next post proves a fit over three tolerances and a turning crank that way, and the [next section](#materials-coatings-and-tolerances) carries the tolerances all the way down to the coats and the tool marks.

### Bounds and level of detail

A world model has to be cheap to ask about the parts of the world you aren't looking at. `.box` lets the renderer and the mesher skip empty space. `.simple` is a shape's envelope: a shaft's, for example, has its gears at their tip circles and its threads at their major diameters. It stands in for the shaft from far away, and it's what a proof or an assembly checks first. `.detail` keeps the grain of the wood and the grooves of the lathe out of the computation until they're big enough to see.

## Materials, coatings, and tolerances

The world isn't made of nominal geometry. This is the feature I'm most excited about, and as far as we know, no CAD system has had one like it. In omega-core, a material isn't a color and a density. It's geometry at the mesoscale, between the size of the part and the size of a microscope's view: the open pores in oak's grain, the half-fused grains on a laser-sintered nylon part, the grooves a lathe leaves on a shaft. Materials are written as processes applied to substances: aluminum turned, ground, or knurled, then anodized, powder coated, or painted. Each process leaves its mark as an offset of the distance field. A coat adds a build, its thickness. A finish adds a relief, its texture. Because they're offsets of the same field the part is made of, the same numbers draw the part, size it, and prove things about it.

{% include extensions/omega.html id='oak' viewer='/assets/blog/omega-core/viewer' file='coated_oak_stick.gsl' poster='/assets/blog/omega-core/coated_oak_stick.png' alt='A stick of white oak under stepped coats of paint, with a scoop and a chamfer cut through them' %}

This is a stick of bandsawn white oak under four stepped coats of paint, each a tenth of a millimeter thick. The renderer moves each coated surface out by its build and its relief, before the booleans that come after it, so the order of operations is part of the model. A shallow scoop cut across the top shows each coat as a band over the grain with no roughness, a fifth coat laid after the cut covers the bands on one side, and a chamfer down the edge shows the whole history. The paint even levels the saw marks under it, by how far apart they are.  When far away (or with Relief switched off), these nuances are optimized away.

The viewer's section tool cuts through the same field. In Color mode, each cut face shows its part's color, and two switches, Coatings and Relief, turn the build and the texture on and off, so you can see the paint bands in the cut, or the bare wood under them. Mesh export takes the same two switches, so a painted part can leave at its painted size.

### Omega's tolerances are the opposite of CAD's

Traditional CAD (NX, Creo, SolidWorks) describes intent: nominal geometry plus requirements as PMI and GD&T, carried as semantic annotations in STEP AP242. The making lives elsewhere: CAM for toolpaths, process planning for tolerance charts, the plater's notes. Variation analysis (CETOL, 3DCS) is a third tool, fed from the drawing or from an overlay of the process.

Omega describes the making, and a model of the making gives you things CAD doesn't:

* **Finish as geometry.** Ra surface roughness emerges from the feed and the tool's nose radius; it isn't a symbol on a surface.
* **Coats as layers with build.** "Inclusive or exclusive of plating" is no longer a drawing note; the field knows.
* **Variation correlated by construction.** CAD stack-ups need hand-built vector loops. Here, one parameter moves the cut and every coat on it.
* **Sound proofs.** `certify`, one of our evaluation tools, proves a claim or disproves it and names the values that fail, where CAD tools use Monte Carlo or root-sum-square.
* **Operation order is part of the model**, as the oak stick shows.

Here's what that buys on a real fit. A k5 bearing seat on a 25 mm journal allows 9 µm on the diameter. A tenth of a millimeter of paint would grow that diameter by 0.2 mm, 22 times the zone, and a lathe's grooves are a few microns deep before anyone coats anything:

* Turned at a 0.2 mm feed with a 0.8 mm nose radius, the seat's grooves are 6.25 µm deep, more than its 4.5 µm of radial zone. `certify` says no, and hands back a box where a groove bottom crosses the limit. That seat has to be ground.
* Grind it, then zinc plate it, with the plater promising 4 to 6 µm. Cut the seat 5 µm under the k5 maximum, and `certify` disproves the fit and hands back a counterexample: 5.75 µm of zinc stands above the maximum. Cut it 6.5 µm under, and both limits are proven for every thickness in the range.
* Plate a turned seat instead, even a finer one, at a 0.1 mm feed with a 0.4 mm nose, and no undercut works. Cut deep enough for the thickest zinc, and the groove bottoms under the thinnest fall below the minimum: `certify` hands back 4 µm of zinc. The plater's 2 µm of scatter and the 3.1 µm grooves don't fit in a 4.5 µm zone.

Those are tolerances read off the making: how far under the maximum to cut, and which finish can carry a plate at all, given what the plater delivers. The groove depths come from the tool's geometry, f²/8r, so those answers are worth trusting. The wood and most of the paints are tuned to look right, and nobody should certify a fit against them yet.

Tolerances are numbers with ranges: `@range` puts a dimension's tolerance band on a slider, and `mechanical/tolerance` carries the ISO 286 limits for common hole and shaft zones, with their sources. The next post hard anodizes a compressor's liner and asks whether the piston still fits.

<!-- TODO(Blake): the k5 proofs were run with examples/bearing_seat_k5.gsl on blake/unified-surface's build (17f571c0), as-made, the zinc ranged 4–6 µm: on a 0.5 mm patch of the turned seat, and a 20 µm slice of the ground one (its surface doesn't change along the seat). The whole 3D seat stays undecided. "No undercut works" for the turned seat is arithmetic (the envelope needs ≥ 5.9 µm; the minimum allows ≤ 5.36 µm), with certify's disproofs at 5.9 and 6.5 µm. -->

{% include extensions/omega.html id='k5' viewer='/assets/blog/omega-core/viewer' file='bearing_seat_k5.gsl' poster='/assets/blog/omega-core/bearing_seat_k5.png' alt='A 6205 ball bearing on its shaft, a quarter cut away, the seat colored by where its surface sits in the k5 zone' %}

*A 6205 bearing on a k5 seat, a quarter cut away. The seat is green where its surface, as made, is inside the zone, blue below it, and red above it. Zoom in to see each lathe groove colored where it lies.*

## Interactivity

A world model is shared. The AI writes it, a person looks at it, and either one should be able to reach in and move something. `@range` puts a number on a slider, and `@point`, `@direction`, `@transform`, and `@spline` turn a value in the program into a handle in the viewer. Drag the slider or the handle, and the model follows. Every evaluation can take a slider's whole range at once.

{% include extensions/omega.html id='joint' viewer='/assets/blog/omega-core/viewer' file='bolted_joint_transform.gsl' poster='/assets/blog/omega-core/bolted_joint_transform.png' alt='An M6 cap screw through a ramped lid into a tapped base, placed by a transform gizmo, with a direction arrow setting the ramp' %}

Here a single `@transform` places a bolted joint. Drag it or turn it, and the counterbore, the clearance hole, the tapped hole, and the screw's length all come along, because they were all built from that one transform.

## Mechanical catalogs

Every part is a duality: it has a job to do, and it has to interface with the world. Metaphorically, everything is a bracket. It holds something up, carries a load, or keeps two things apart, and there's usually room to make it better at that. That's where the innovation goes, and why products like [nTop](https://www.ntop.com) are so popular with high-performance problems.  Where a part meets the rest of the world, however, is almost always standard: screws, bearings, threads, and holes that somebody standardized decades ago so nobody would have to think about them again, and anything that transmits torque has an ISO standard.

The dual halves are opposites in a way that matters to an AI. An interface carries very little information but demands a lot of precision. "A 6205 on a k5 seat" is a handful of tokens, and it pins a diameter to within 9 µm. A job carries a lot of information but forgives a lot: there are many good brackets, and finding a better one for an application matters. 

Most attempts to get mechanical engineering into a model's latent space appear to embed the whole part. They spend their capacity relearning interfaces that carry almost nothing, and they still can't hold them to their tolerances. Topology optimization has the opposite problem. It's very good at the job, but it treats the interfaces as keep-out regions drawn in by hand: frozen boundaries it can't reason about. It can't pick the screw, change the grip, or notice that the bearing needs a shoulder.

An AI should treat the dual halves differently. An interface should cost it a designation: it says "an M6 cap screw here, through these two parts" and moves on, not draw a screw. Its effort belongs to the job. In Omega, both halves live in the same program. The job is a program you can differentiate, as in the [sensitivity map](#automatic-differentiation) above. In addition to differentiating over shape, this approach lets us call out fasteners to spec instead of optimizing them as geometry, just like an engineer would.  

So we've encoded the relevant standards, for fasteners and for the mechanical features that go with them, and made them easy to use. Every table cites its sources. Metric sizes from M1 to M64 live in one table, one row per size, and the threads, fasteners, and clearance holes all read from it, so they can't disagree about which sizes exist. Built on that table are ISO 4762 cap screws, countersunk screws and set screws, nuts and washers, ISO 68-1 threads and their undercuts, deep-groove ball bearings and their seats, involute spur, helical, and bevel gears, and shafts stacked up from segments. You declare a joint once, as an axis or a face. Insert a screw into it, and the screw comes back with the counterbore, the clearance hole, and the tapped hole cut in the parts it joins, and with its length picked from the grip. Holes are dimensioned from the mouth, the way a drawing calls them out, so the numbers in the code are the numbers on the print.

That's what makes bottom-up design work for an AI. It picks a screw, a bearing, or a gear by its designation and says where it goes, and the library works out every dimension. The AI orchestrates each part instead of drafting it, and saves its effort for the side of engineering that needs it.

{% include extensions/omega.html id='gearbox' viewer='/assets/blog/omega-core/viewer' file='motorcycle-gearbox.gsl' poster='/assets/blog/omega-core/motorcycle-gearbox.png' play='hover' transport='true' render_scale='0.5' fullscreen_scale='0.25' alt='A four-speed constant-mesh motorcycle gearbox, its case cut away to show the shafts, gears, dog rings and shift drum' %}

## Tools

A world model you can't check is a guess, and the payoff for geometry as code is that every property above can be checked. omega-core evaluates a document's fields from the command line and from Python: values, gradients, bounds, volumes, the tightest spot in a gap, and proofs that hold over whole regions of space, sliders, and time. That's the subject of the next post, which will cover:

* **What the LLMs taught us**, from months of putting these tools in front of frontier models: they verify rather than explore and they read code better than they can compute integrals.
* **From answers to proofs.** A part is a function, so "do these parts collide?" becomes "is this function ever negative?", and interval arithmetic can answer that for every point in a box, every value of a parameter, and every instant of a motion.
* **Breaking a compressor.** Four questions engineers ask every day, asked of an air compressor: what's the biggest flywheel we can use, does the piston still fit after anodizing, does the connecting rod have clearance through its articulation envelope, and can you swing a ratchet on the head's cap screws.
* **How much you can know without looking**, where derivatives, intervals, and unit gradient fields let a proof cover seven dimensions without visiting them.
* **Coming to a coding agent near you**: the same tools for [text-to-cad](https://github.com/earthtojake/text-to-cad).

## May I try Omega now?

Last time, the answer was "probably not yet," with a promise to deliver an open software stack once it had seen some bake time. So:

```sh
pip install omega-core
gsl viewer
```

That gets you the compiler, the WebGPU viewer with its examples, and every tool in this post, under the MIT license. Here's what's in the box that we don't think you'll find anywhere else:

* **More advanced CAD modeling than any open source implicit project.**
* **Unique evaluators** that improve an LLM's ability to understand CAD.
* **Integrated mesoscale, tolerance-aware modeling, and rendering**, down to a surface finish's effect on a tolerance.
* **A bespoke language** that expresses and evaluates geometry more effectively.
* **An opinionated architecture**, from four years of research by a team formed for this cause.

### nTop versus Omega

If you're looking for a first-class desktop experience on implicit geometry, in an enterprise-class product, with a road back to CAD, that's [nTop](https://www.ntop.com). Full disclosure: I used to be its CTO, and I'm still a Fellow there.  Omega does not scale as well as nTop.  

Here's what nTop does that Omega doesn't pretend to:

* **A real desktop application.** GPU-accelerated implicits that update while you drag a parameter, with structural and thermal simulation, topology optimization, and a GPU fluids solver in the box.
* **A road back to CAD.** Implicit bodies leave as Parasolid or STEP for your system of record, and as meshes or nTop's own implicit format for build prep and simulation.
* **Enterprise plumbing.** The notebook you built at your desk runs headless from a command line or a container, on floating or on-premise licenses.
* **AI where it's safe.** nTop's new CTO, Marc Jacobs, [put it well](https://ntop.com/resources/blog/from-idea-to-decision-what-were-learning-about-ai-in-engineering): "Language models are probabilistic, and engineering results can't be." Agents reason about the trade study, and geometry that regenerates the same way every time does the computing.

Same idea, different jobs. nTop is where you'd do the work. Omega is where we find out what the work could become.

### Technical notes

Under the hood, omega-core evaluates on [Matt Keeter's](https://www.mattkeeter.com/) [Fidget](https://www.mattkeeter.com/projects/fidget/).

Thanks to Digital Metal for the inspiration for the casting video.  While certain details are removed, the sprue and text are derived from an old version of their actual process.  
