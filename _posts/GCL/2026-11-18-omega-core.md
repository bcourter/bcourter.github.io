---
title: Gradient Control Laboratories releases Omega Core
layout: article
tags: SDF UGF Differentiable AI/ML GCL
published: false  # in review at /preview/omega-core/; remove this line (and delete preview/omega-core) at launch
---

Today we're releasing Omega Core, [Gradient Control Laboratories'](https://www.gradientcontrol.com) reference implicit modeler. It already powers several applications, including OmegaAI, where an LLM writes geometry as code.

Here's what investment casting looks like in Omega, inspired by our work with [Digital Metal](https://www.digitalmetal.io/). We made the whole demo in Omega, including the music.

{% include extensions/omega.html id='casting' viewer='/assets/blog/omega-core/viewer' file='casting-demo.gsl' poster='/assets/blog/omega-core/casting-demo.png' play='hover' transport='true' fullscreen_scale='0.5' alt='Investment casting a drill bit on a printed tree, in captioned steps set to music' %}

<!--more-->

## Previously, on Omega

In February, I [made the case](/2026/02/07/geometry-as-code.html) that LLMs are likely to benefit from geometry-as-code, which, unlike most CAD scripting setups, doesn't rely on an external kernel. Our approach was crude: we pasted a language spec into the prompt. Even so, frontier models started drawing rockets, rovers, and an F1 steering wheel while I sat in the audience at NASA's Text-to-Spaceship symposium. It made for a great demo.

Around then we started designing the language for LLMs first. They were already producing models on par with other text-to-CAD tools, without ever seeing what they'd drawn. So we borrowed an idea from [text-to-cad](https://github.com/earthtojake/text-to-cad): render the result and send the image back to the model through an OpenRouter tool call.

Meanwhile, I was giving talks about how implicit signals could be useful to AI. For example, if you know, for every point, roughly how far it is to each part and in which direction, you also know where two parts interfere and by how much. What other signals could geometry-as-code provide as tools? Maybe images weren't the most efficient form of feedback.

So we let the LLMs start asking questions. Let's see where that has led.

## How's it been going?

Last time, Omega was a language, a viewer, and a prompt. Nine months later, here's where we're using it:

* **An MES-integrated system for [Digital Metal](https://www.digitalmetal.io/)**, whose casting process is shown in the demo above.
* Two applications for **[Elastium](https://elastium.io)**.
* **OmegaAI**, the agent behind last time's rockets, which we previewed in May and plan to update soon.
* The implicit modeler in **[text-to-cad](https://github.com/earthtojake/text-to-cad)**, the apparent open source leader in LLM-driven CAD.
* **The lightweight viewer** that comes with Omega Core, which you can install at the bottom of this post.

Those projects gave us places to try things and time to see what held up. By the end of the summer, most of the language was in place and we could turn our attention to the modeling libraries. Now it's turning out parts daily in production workflows.

## What's in Omega Core

We named our modeler Omega because Ω is the standard symbol for the domain of an engineering problem.  Our goal was to create a code-first representation that would model real parts, including both the shape and the material, possibly as they evolve over time.  

Our main design objective holds for both humans and LLMs: the most elegant language for shape. That language, GSL (the GCL Shape Language), is our third effort at a modern, concise environment for modeling parts. Writing our own language meant passing on Python, the language the models know best, which we tried in our second experiment. What we got in return was a shorter way to describe a part, which some might recognize as lower Kolmogorov complexity. We made a similar trade with unit gradient fields: they're stricter than you'd want for graphics, but in CAD we care how far away a surface is, not just where to draw it.  Unit gradient fields are more expressive for CAD and easier to close, algebraically, than signed distance fields.

Somewhere along the way, it became clear we were building something potentially bigger: the best possible domain for world modeling, depending on how one defines world modeling. Most of what gets called a world model these days predicts what the world looks like next. That's a fine thing to have, but an engineer can't sign it. An engineering world model has to answer questions, and the answers have to hold: where things are and how they move, what they're made of and how they were made, what happens when a number changes, and whether the parts still fit when it does. When geometry is code, every one of those is a question about the program, and the compiler can answer it.

So here's what we think belongs in world-modeling CAD:

1. **[Computational properties](#computational-properties).** Every shape offers rich properties that the compiler can compute about it: derivatives, a second distance, bounds, tolerances, and appearance.
2. **[Materials, coatings, and tolerances](#materials-coatings-and-tolerances).** The world is made of stuff, as it was made, while CAD only documents acceptance criteria.
3. **[Interactivity](#interactivity).** People and models share the same world, and both get to move and animate things in it.
4. **[Mechanical catalogs](#mechanical-catalogs).** Most mechanical interfaces are standardized. An LLM should be able to call out a standard fastener or interface by designation instead of reinventing it.
5. **[Tools](#tools).** We can efficiently navigate fitness functions of multidimensional design spaces by reasoning about code.

## Computational properties

A world model has to be asked things, not just looked at. Pick a point in space: a GSL shape gives you a number there, and you can also ask which way the nearest surface faces, or what happens to it when a dimension changes. Here's everything our implicits know, if asked:

* **`.dp`**, the gradient in space: the surface normal on the surface, and which way is out everywhere else.
* **`.dtime`**, the rate of change in time.
* **`.d(var)`**, the partial derivative with respect to any top-level variable: a slider, a dimension, or a tolerance. Derivatives chain, so `.dtime.dtime` is an acceleration.
* **`.tolerance`**, the limits of the feature.
* **`.second`**, the distance to the second-nearest surface, which can be used to find the medial axis and represent edges.
* **`.color`** and **`.material`**, what it looks like and what it's made of, down to the coats and the tool marks.
* **`.u`** and **`.v`**, a body's own surface frame, which finishes and textures follow while independent of part topology.
* **`.detail`** and **`.detailSize`**, fine detail drawn only where it's big enough to see.
* **`.simple`**, a stand-in for the shape from far away, and the model you'd hand to a proof or an assembly.
* **`.box`**, where the shape lives. `shape.box = auto;` asks the compiler to work it out from the geometry, and other expressions can read it.

None of these require an external kernel, and you don't write a second model to compute any of them. Each property has its own rules, and the compiler applies them to the same program when you ask for it. That's our architectural bet. B-rep and mesh modelers sit on a binary kernel that an AI can call but can't reason about. Omega consists only of a language, a compiler, and libraries: every shape, down to the standard library's screws and bearings, is source code the AI can read.

### Automatic differentiation

The compiler differentiates the program with forward-mode automatic differentiation. There are no finite differences, and nothing gets regenerated at a nudged value. For example, we can compute velocity and acceleration:

{% include extensions/omega.html id='kepler' viewer='/assets/blog/omega-core/viewer' file='kepler_planet.gsl' poster='/assets/blog/omega-core/kepler_planet.png' play='hover' transport='true' alt='A lumpy moon on an elliptical orbit around a planet, with velocity and acceleration arrows' %}

The orbit solves Kepler's equation with four Newton steps every frame. Watch the yellow and red arrows on the moon: its velocity, `center.dtime`, and its acceleration, `center.dtime.dtime`, require no extra code. Nobody wrote the mechanics down for them, and the acceleration still points at the planet the whole way round, as Kepler's second law says it must. The moon's color is one more derivative: blue while its distance to the planet shrinks, red while it grows.

{% include extensions/omega.html id='sensitivity' viewer='/assets/blog/omega-core/viewer' file='sensitivity_map.gsl' poster='/assets/blog/omega-core/sensitivity_map.png' alt='A two-boss link shaded red and blue by how fast each point moves when the center distance changes' %}

The same operator works on any number in the model. Shade a part by its `.d()` with respect to a dimension, and you get a sensitivity map: every point on the surface colored by how fast it moves when that dimension changes.

### Second closest distance and edges

A field tells you the distance to the nearest surface. Omega Core also tells you the distance to the second-nearest one, `.second`. Where the two agree, you're on a crease.

{% include extensions/omega.html id='edges' viewer='/assets/blog/omega-core/viewer' file='sphere_cube_torus.gsl' poster='/assets/blog/omega-core/sphere_cube_torus.png' alt='A sphere, a box, and a torus joined with a sharp union, their seams drawn as lines' %}

The sphere, cube, and torus here are joined with a sharp union, and the seams are picked out in black from nothing but the field and its second distance. The dot product of their two gradients says how squarely the surfaces meet, which keeps the line the same width at shallow creases and steep ones. There's no topology, no edge list, and no face IDs. An edge is just where two distances agree.

### Tolerance propagation

Say you're checking the clearance between two parts. They fit at nominal. Do they still fit at every size the drawing allows?

In GSL, you give the dimension its allowed range with `@range`. You can drag the slider to see what happens at one size, or use interval arithmetic to check the whole range at once. The result is a bound: it can be wider than the actual spread, but it won't leave out an allowed value.

The derivative, `.d()`, tells you something else: which way the clearance changes as the dimension grows. If increasing the dimension always closes the gap, you know where to look for the tightest fit: at the high end. The same reasoning works across several dimensions when you can establish the direction for each one.

It will take a follow-up post to show how we prove a fit over three tolerances and a turning crank that way. First, though, there's something a nominal dimension won't tell you: how much room the coating and the tool marks take up.

### Bounds and level of detail

In computer graphics, we try not to compute the parts of the world you aren't looking at. `.box` lets the renderer and the mesher skip empty space. `.simple` is a shape's envelope: a shaft's, for example, has its gears at their tip circles and its threads at their major diameters. It stands in for the shaft from far away, and it's what a proof or an assembly checks first. `.detail` keeps the grain of the wood and the grooves of the lathe out of the computation until they're big enough to see.

## Materials, coatings, and tolerances

The world isn't made of nominal geometry. This is the feature I'm most excited about, and as far as we know, no CAD system has had one like it. In Omega Core, a material isn't a color and a density. It's geometry at the mesoscale, between the size of the part and the size of a microscope's view: the open pores in oak's grain, the half-fused grains on a laser-sintered nylon part, the grooves a lathe leaves on a shaft. Materials are written as processes applied to substances: aluminum turned, ground, or knurled, then anodized, powder coated, or painted. Each process leaves its mark as a variable offset of the unit gradient field. A coat adds a build, its thickness. A finish adds a relief, its texture. These modulations of the part field unite three concepts across manufacturing: drawing the surface, knowing the size of all layers, and being certain about how it interacts with its surroundings.

{% include extensions/omega.html id='oak' viewer='/assets/blog/omega-core/viewer' file='coated_oak_stick.gsl' poster='/assets/blog/omega-core/coated_oak_stick.png' alt='A stick of white oak under stepped coats of paint, with a scoop and a chamfer cut through them' %}

We started with a stick of bandsawn white oak and gave it four stepped coats of paint, each a tenth of a millimeter thick. Then we cut a shallow scoop across the top. You can count the coats in the bands above the grain. On one side, a fifth coat hides those bands because we painted it after the cut. Follow the chamfer down the edge and you can see the whole sequence.

The order matters because each coat changes the surface the next cut will meet. The paint even levels the saw marks beneath it according to their spacing. Zoom out and the renderer skips the detailed relief; you can also switch Relief off yourself in Render / Detail.

The Section view cuts through the same field. In Color mode, each cut face shows its part's color, and two switches, Coatings and Relief, turn the build and the texture on and off, so you can see the paint bands in the cut, or the bare wood under them. Mesh export takes the same two switches, so a painted part can leave at its painted size.

### Omega's tolerances are the opposite of CAD's

In a traditional CAD workflow, the drawing tells you what the finished part has to meet. Systems like NX, Creo, and SolidWorks carry those requirements as PMI and GD&T, semantic annotations in STEP AP242. To find out how the shop will meet them, you look somewhere else: the CAM toolpath, the process planner's tolerance chart, the plater's notes. If you want to analyze variation, that usually means another tool, such as CETOL or 3DCS.

If you think about a CAD drawing, it defines the acceptance criteria for a part.  It separates accountability between the manufacturer and the customer of a part.  Drawings are a business necessity, and that abstraction necessarily hides any unspecified making.

Omega describes the making: the cut and the coat are operations in the model itself. It's the opposite perspective from CAD:

* **Finish as geometry.** Ra surface roughness emerges from the feed and the tool's nose radius; it isn't a symbol on a surface.
* **Coats as layers with build.** "Inclusive or exclusive of plating" is no longer a drawing note; the field knows.
* **Variation correlated by construction.** CAD stack-ups need hand-built loops. Here, one parameter moves the cut and every coat on it.
* **Sound proofs.** `certify`, one of our evaluation tools, proves that tolerance limits hold over a range of values and can tell you values that break them, where CAD tools need to sample with Monte Carlo or estimate with root-sum-square.  We even know what questions we can't answer.
* **Operation order is part of the model**, as the oak stick shows.

Here's what that looks like on a real part. A ball bearing slides onto a shaft, and the stretch of shaft it sits on, the seat, has to be just the right size: too big and the bearing won't go on, too small and it creeps around the shaft. Engineers write that size as a code from the ISO 286 standard, and "k5" is the usual code for a seat like this one. It's a very tight window: 9 µm on the diameter. One of the oak stick's coats of paint would blow right through it.

{% include extensions/omega.html id='k5' viewer='/assets/blog/omega-core/viewer' file='bearing_seat_k5.gsl' poster='/assets/blog/omega-core/bearing_seat_k5.png' alt='Quarter cutaway of a 6205 ball bearing on a shaft, exposing the lathe grooves on the color-coded bearing seat' %}

*A 6205 bearing on its seat, a quarter cut away. The seat is green where its surface is inside the window, blue where it's too small, and red where it's too big. Zoom in and you can follow the color across a single lathe groove.*

As it opens, the seat comes straight off a lathe, and it's blue: the lathe's grooves are deeper than the whole window. With the sliders in the Parameters panel, you can make or break the fit with:

* **The machining accuracy.** `feed` and `noseRadius` set how deep the lathe's grooves are. Slow the feed and the seat turns green. Push `ground` past halfway, and the seat is ground smooth instead.
* **The coating.** `zincThickness` plates the seat with zinc. On a ground seat, a few microns of zinc turns it red.
* **The undercut.** `undercut` cuts the seat smaller before it's plated, to leave room for the zinc. Undercut it as much as the zinc is thick, and it's green again.

That's the point: when you coat a part, Omega tracks the coat. The zinc is part of the shape, so the colors, the mesh, and the proofs all see the finished size, not the drawing's.

A plater promises a range of thicknesses, though, not one. The slider shows one at a time; `certify` checks the whole range at once and proves whether your undercut covers it. The grooves come straight from the tool's geometry, so those answers are worth trusting. 

If you want to try a different fit, `mechanical/tolerance` has the ISO 286 limits for common hole and shaft zones, along with their sources. In the next post we'll try a different coating, too: after we hard-anodize a compressor liner, does the piston still fit?

## Interactivity

CAD models, and presumably world models, are shared. AI agents write them, humans review them, and either one should be able to reach in and move something. Once the AI has drawn a mechanism, most CAD users would grab it to move it rather than type new coordinates. `@range` puts a number on a slider, and `@point`, `@direction`, `@transform`, and `@spline` turn a value in the program into a handle in the viewer. Either way, you're changing the same value the AI would change in the code, and every evaluation can still take a slider's whole range at once.

{% include extensions/omega.html id='joint' viewer='/assets/blog/omega-core/viewer' file='bolted_joint_transform.gsl' poster='/assets/blog/omega-core/bolted_joint_transform.png' alt='An M6 cap screw through a stepped lid into a tapped base, placed by a transform gizmo, with a direction arrow choosing the thick side of the lid' %}

Here a `@transform` gizmo places a bolted joint. Drag it or turn it, and the counterbore, the clearance hole, the tapped hole, and the screw all come along, because they were all built from that one transform. A second handle, a `@direction` arrow, sets the lid's step: the thick side is the side it points to. Slide the screw across the step, and the grip changes, so the library picks a new screw length.

The unifying idea behind Omega is the 1:1:1 relationship between GSL code, the 3D model, and the internal abstract syntax tree managed by our compiler.  While this isomorphism underlies the entire system, our annotation system tags any first-class concept for users, AI, and the compiler.  For example, adding `@range` turns a variable from a constant, which benefits from optimization, into a uniform variable, which gets special wiring for real-time editing on the GPU.

## Mechanical catalogs

Every part is a duality: it has an engineering job to do, and it has to interface with the world. Metaphorically, everything is a bracket. It holds something up, carries a load, or keeps two things apart, and there's usually room to make it better at that. A heat sink can be thought of as a bracket between hot and cold thermal reservoirs.  That's where the innovation goes, and why products like [nTop](https://www.ntop.com) are so popular in high-performance engineering. 

Where a part meets the rest of the world, however, is almost always standard: screws, bearings, threads, and holes that somebody standardized decades ago so nobody would have to think about them again, and anything that transmits torque or carries a load between parts has an ISO standard.

The dual halves are opposites in a way that matters to an AI. An interface carries very little information but demands a lot of precision: "A 6205 on a k5 seat" takes a handful of tokens to say, and it pins a diameter to within 9 µm. The job is the other way around: plenty of brackets will carry the load, and it's often worth charting optimal points in a design space.

Most attempts to get mechanical engineering into an AI model's latent space appear to embed the whole part. They spend their capacity relearning interfaces without knowing why, and they still can't hold them to their tolerances. Topology optimization has the opposite problem. It's very good at finding optimal configurations, but it treats the interfaces as keep-out regions drawn in by hand: frozen boundaries it can't reason about. It can't pick the screw, change the grip, or notice that the bearing needs a shoulder.

An AI should treat the dual halves differently. I want it to say "an M6 cap screw here, through these two parts" and get back to designing the bracket, not draw a screw. In Omega, both halves live in the same program. The AI can change the bracket and see where the shape is sensitive, as in the [sensitivity map](#automatic-differentiation) above. For the screw, it calls out the spec, just like an engineer would.

So we've encoded the relevant standards, for fasteners and for the mechanical features that go with them, and made them easy to use. Every table cites its sources. Metric sizes from M1 to M64 live in one table, one row per size, and the threads, fasteners, and clearance holes all read from it, so they can't disagree about which sizes exist. Built on that table are ISO 4762 cap screws, countersunk screws and set screws, nuts and washers, ISO 68-1 threads and their undercuts, deep-groove ball bearings and their seats, involute spur, helical, and bevel gears, and shafts stacked up from segments. You declare a joint once, as an axis or a face. Insert a screw into it, and the screw comes back with the counterbore, the clearance hole, and the tapped hole cut in the parts it joins, and with its length picked from the grip. Holes are dimensioned from the mouth, the way a drawing calls them out, so the numbers in the code are the numbers on the print.

That's what makes bottom-up design work for an AI. It picks a screw, a bearing, or a gear by its designation and says where it goes, and the library works out every dimension. The gearbox below picks its bearings that way. Deciding where a bearing goes is the interesting part; looking up its bore isn't.

{% include extensions/omega.html id='gearbox' viewer='/assets/blog/omega-core/viewer' file='motorcycle-gearbox.gsl' poster='/assets/blog/omega-core/motorcycle-gearbox.png' play='hover' transport='true' fullscreen_scale='0.25' alt='A four-speed constant-mesh motorcycle gearbox, its case cut away to show the shafts, gears, dog rings and shift drum' %}
*Without materials, animation, or whitespace, this motorcycle transmission is about 200 lines of GSL. You can see the code with the `<\>` button.*

## Tools

The payoff for geometry as code is that every property above can be checked.  What the level set method solved with voxels, we solve with our compiler, interval arithmetic, and unit gradient fields.  Omega Core evaluates a document's fields: values, gradients, bounds, volumes, the tightest spot in a gap, and proofs that hold over whole regions of space, ranges of values, and time. That's the subject of the next post, which will cover:

* **What the LLMs taught us**, from months of putting these tools in front of frontier models: they told us to verify rather than explore, and they read code better than they can compute integrals.
* **From answers to proofs.** A part is a function, so "do these parts collide?" becomes "is this function ever negative?", and interval arithmetic can answer that for every point in a box, every value of a parameter, and every instant of a motion.
* **Invalidating a mechanical assembly.** We ask four questions of an air compressor: what's the biggest flywheel we can use, does the piston still fit after anodizing, does the connecting rod have clearance through its articulation envelope, and can you swing a ratchet on the head's cap screws.
* **How much you can know without looking**, where derivatives, intervals, and unit gradient fields let a proof cover seven dimensions without visiting them.
* **Harness independence**: the same tools for [text-to-cad](https://github.com/earthtojake/text-to-cad), as proof of concept.

## May I try Omega now?

Last time I said "probably not yet." This time, yes. The quickest way in is to point your coding LLM at [our GitHub repository](https://github.com/Gradient-Control-Laboratories/omega-core) and have it fire up a viewer, or ask it for a part. The language guide, the standard library, and the examples it needs to write GSL are all there.

If you work in Python:

```sh
pip install omega-core
gsl viewer
```

That gets you the compiler, the WebGPU viewer with its examples, and every demo in this post, under the MIT license. The `omega_core` module asks a model the questions from this post: values, derivatives, bounds, volumes, and `certify`'s proofs. `omega_core.skill()` returns the GSL reference, written for an LLM to read before it writes any GSL. 

Here's why you might consider Omega over boundary representations or graphics-oriented implicit modelers:

* **More advanced CAD modeling than any open source implicit project.**
* **Unique evaluators** that improve an LLM's ability to understand CAD.
* **Integrated mesoscale, tolerance-aware modeling, and rendering**, down to a surface finish's effect on a tolerance.
* **A bespoke language** that expresses and evaluates geometry more effectively.
* **An opinionated architecture**, from four years of research by an experienced team formed precisely for this cause.

### nTop versus Omega

If you're looking for a first-class desktop experience on implicit geometry, in an enterprise-class product, with best-in-class CAD compatibility, that's [nTop](https://www.ntop.com). Full disclosure: I used to be its CTO, and I'm still a Fellow there.  

Here's what nTop does that isn't on the Omega roadmap:

* **A real desktop application.** nTop's optimized implicits update while you drag a parameter, with structural and thermal simulation, topology optimization, and a GPU fluids solver in the box.  
* **Performance.** Omega, which embraces abstraction, does not scale as well as nTop, which embraces performance.  
* **A round trip back to CAD.** Implicit bodies leave as Parasolid or STEP for your system of record, and as meshes or nTop's own implicit format for build prep and simulation.
* **Enterprise plumbing.** The notebook you built at your desk runs headless from a command line or a container, with IT-friendly enterprise features.
* **AI where it's safe.** Marc Jacobs, nTop's CTO, [put it well](https://ntop.com/resources/blog/from-idea-to-decision-what-were-learning-about-ai-in-engineering): "Language models are probabilistic, and engineering results can't be." Agents reason about the trade study, but the computing is achieved with geometry that evaluates the same way every time.

nTop is where you do engineering work.  Omega is where we find out how engineering work could evolve.

## Summary

Omega Core is a language, a compiler, and libraries for modeling real parts as code, with no kernel underneath. To recap:

* **Every shape answers questions.** Derivatives in space, time, and any parameter, a second distance for edges, bounds, tolerances, and appearance, all computed by the compiler from one program.
* **Parts are modeled as they're made.** Coats have build and finishes have relief, so the colors, the mesh, and the proofs see the finished size, down to a few microns of zinc on a k5 seat.
* **People and AI share the model.** Sliders and handles change the same values the AI writes.
* **Interfaces come from standards.** The AI calls out a screw, a bearing, or a gear by designation, and spends its effort on the part's job.
* **Everything can be checked.** Interval arithmetic turns "does it fit?" into a proof over a multidimensional domain. That's the next post.

If you have a new modeling project ahead, especially one connected with LLMs, we hope you'll give Omega a try!

## Technical notes

Under the hood, Omega Core evaluates on [Matt Keeter's](https://www.mattkeeter.com/) [Fidget](https://www.mattkeeter.com/projects/fidget/). The compiler is written in Go, and the viewer draws with three.js on WebGPU.

Every demo on this page is the viewer that comes with Omega Core, exported by `gsl export` as static files: the shaders are compiled ahead of time, and nothing runs on a server. The code button on each one shows its GSL.

The casting demo's music is GSL too. The model's `audio(...)` outputs compile to Web Audio, so the same program that draws each frame also makes the sound.

Thanks to Digital Metal for inspiring the casting video. We left out some details, but the sprue and the lettering come from an earlier version of their actual process.

The casting video dissolves parts in and out of place using an implicit modeling trick that might be familiar to anyone who read Abbott's *Flatland* or *The Hitchhiker's Guide to the Galaxy*: the implicit can be considered a four-dimensional object that passes into and out of 3D space. 

{% include extensions/omega.html id='hedgehog' viewer='/assets/blog/omega-core/viewer' file='hedgehog.gsl' poster='/assets/blog/omega-core/hedgehog.png' alt='A hedgehog with banded cream and brown quills grown from a surface map of its back, pink cupped ears, and black eyes' %}