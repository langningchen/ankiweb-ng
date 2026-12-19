/* Anki Web NG — Image Occlusion review runtime.
 *
 * Ported from Anki's core/ts/routes/image-occlusion/{review.ts,canvas-scale.ts,
 * shapes/*,tools/lib.ts} so the default "Image Occlusion" note type's card
 * template (`window.anki.imageOcclusion.setup()`) works in the browser both in
 * the reviewer and inside preview iframes.
 *
 * Copyright: Anki Software, LLC and contributors
 * License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
 *
 * The image occlusion editor (creating/editing masks, ImageOcclusionService)
 * is intentionally not part of this runtime; only the review rendering path
 * (setup / drawShape / shape parsing / mask toggle) is implemented.
 */
(function () {
    "use strict";

    var SHAPE_MASK_COLOR = "#ffeba2";
    var TEXT_BACKGROUND_COLOR = "#ffffff";
    var TEXT_FONT_FAMILY = "Arial";
    var TEXT_PADDING = 5;
    var TEXT_FONT_SIZE = 40;
    var TEXT_COLOR = "#000000";

    function xToNormalized(size, x) {
        return x / size.width;
    }
    function yToNormalized(size, y) {
        return y / size.height;
    }
    function xFromNormalized(size, x) {
        return Math.round(x * size.width);
    }
    function yFromNormalized(size, y) {
        return Math.round(y * size.height);
    }

    function floatToDisplay(number) {
        if (Number.isNaN(number) || number == 0) {
            return ".0000";
        }
        return number.toFixed(4).replace(/^0+|0+$/g, "");
    }

    var ANGLE_STEPS = 10000;
    function angleToStored(angle) {
        var angleDeg = Number(angle) % 360;
        return Number.isNaN(angleDeg) ? null : Math.round((angleDeg / 360) * ANGLE_STEPS);
    }
    function storedToAngle(x) {
        var angleSteps = Number(x) % ANGLE_STEPS;
        return Number.isNaN(angleSteps) ? null : (angleSteps / ANGLE_STEPS) * 360;
    }

    class Shape {
        constructor(params) {
            var p = params || {};
            this.left = p.left === undefined ? 0 : p.left;
            this.top = p.top === undefined ? 0 : p.top;
            this.angle = p.angle === undefined ? 0 : p.angle;
            this.fill = p.fill === undefined ? SHAPE_MASK_COLOR : p.fill;
            this.occludeInactive = p.occludeInactive;
            this.ordinal = p.ordinal === undefined ? undefined : p.ordinal;
            this.id = p.id;
        }

        toDataForCloze() {
            var angle = angleToStored(this.angle);
            var data = {
                left: floatToDisplay(this.left),
                top: floatToDisplay(this.top),
            };
            if (angle) {
                data.angle = angle.toString();
            }
            return data;
        }

        normalPosition(size) {
            return {
                left: xToNormalized(size, this.left),
                top: yToNormalized(size, this.top),
            };
        }

        toNormal(size) {
            var p = Object.assign({}, this, this.normalPosition(size));
            return new Shape(p);
        }

        absolutePosition(size) {
            return {
                left: xFromNormalized(size, this.left),
                top: yFromNormalized(size, this.top),
            };
        }

        toAbsolute(size) {
            return new Shape(Object.assign({}, this, this.absolutePosition(size)));
        }
    }

    class Rectangle extends Shape {
        constructor(params) {
            var p = params || {};
            var rest = Object.assign({}, p);
            delete rest.width;
            delete rest.height;
            super(rest);
            this.width = p.width === undefined ? 0 : p.width;
            this.height = p.height === undefined ? 0 : p.height;
            this.id = "rect-" + new Date().getTime();
        }

        toDataForCloze() {
            var data = Shape.prototype.toDataForCloze.call(this);
            data.width = floatToDisplay(this.width);
            data.height = floatToDisplay(this.height);
            if (this.fill !== SHAPE_MASK_COLOR) {
                data.fill = this.fill;
            }
            return data;
        }

        toNormal(size) {
            var p = Object.assign({}, this, this.normalPosition(size));
            p.width = xToNormalized(size, this.width);
            p.height = yToNormalized(size, this.height);
            return new Rectangle(p);
        }

        toAbsolute(size) {
            var p = Object.assign({}, this, this.absolutePosition(size));
            p.width = xFromNormalized(size, this.width);
            p.height = yFromNormalized(size, this.height);
            return new Rectangle(p);
        }
    }

    class Ellipse extends Shape {
        constructor(params) {
            var p = params || {};
            var rest = Object.assign({}, p);
            delete rest.rx;
            delete rest.ry;
            super(rest);
            this.rx = p.rx === undefined ? 0 : p.rx;
            this.ry = p.ry === undefined ? 0 : p.ry;
            this.id = "ellipse-" + new Date().getTime();
        }

        toDataForCloze() {
            var data = Shape.prototype.toDataForCloze.call(this);
            data.rx = floatToDisplay(this.rx);
            data.ry = floatToDisplay(this.ry);
            if (this.fill !== SHAPE_MASK_COLOR) {
                data.fill = this.fill;
            }
            return data;
        }

        toNormal(size) {
            var p = Object.assign({}, this, this.normalPosition(size));
            p.rx = xToNormalized(size, this.rx);
            p.ry = yToNormalized(size, this.ry);
            return new Ellipse(p);
        }

        toAbsolute(size) {
            var p = Object.assign({}, this, this.absolutePosition(size));
            p.rx = xFromNormalized(size, this.rx);
            p.ry = yFromNormalized(size, this.ry);
            return new Ellipse(p);
        }
    }

    class Point {
        constructor(params) {
            var p = params || {};
            var x = Number(p.x);
            var y = Number(p.y);
            this.x = Number.isFinite(x) ? x : 0;
            this.y = Number.isFinite(y) ? y : 0;
        }
    }

    class Polygon extends Shape {
        constructor(params) {
            var p = params || {};
            var rest = Object.assign({}, p);
            delete rest.points;
            super(rest);
            this.points = p.points || [];
            this.id = "polygon-" + new Date().getTime();
        }

        toDataForCloze() {
            var data = Shape.prototype.toDataForCloze.call(this);
            data.points = this.points
                .map(function (pt) { return floatToDisplay(pt.x) + "," + floatToDisplay(pt.y); })
                .join(" ");
            if (this.fill !== SHAPE_MASK_COLOR) {
                data.fill = this.fill;
            }
            return data;
        }

        toNormal(size) {
            var points = this.points.map(function (pt) {
                return { x: xToNormalized(size, pt.x), y: yToNormalized(size, pt.y) };
            });
            var p = Object.assign({}, this, this.normalPosition(size));
            p.points = points;
            return new Polygon(p);
        }

        toAbsolute(size) {
            var points = this.points.map(function (pt) {
                return { x: xFromNormalized(size, pt.x), y: yFromNormalized(size, pt.y) };
            });
            var p = Object.assign({}, this, this.absolutePosition(size));
            p.points = points;
            return new Polygon(p);
        }
    }

    class Text extends Shape {
        constructor(params) {
            var p = params || {};
            var rest = Object.assign({}, p);
            delete rest.text;
            delete rest.scaleX;
            delete rest.scaleY;
            delete rest.fill;
            delete rest.fontSize;
            super(rest);
            this.fill = p.fill === undefined ? TEXT_COLOR : p.fill;
            this.text = p.text === undefined ? "" : p.text;
            this.scaleX = p.scaleX === undefined ? 1 : p.scaleX;
            this.scaleY = p.scaleY === undefined ? 1 : p.scaleY;
            this.fontSize = p.fontSize;
            this.id = "text-" + new Date().getTime();
        }

        toDataForCloze() {
            var data = Shape.prototype.toDataForCloze.call(this);
            data.text = this.text;
            data.scale = floatToDisplay(this.scaleX);
            if (this.fontSize) {
                data.fs = floatToDisplay(this.fontSize);
            }
            if (this.fill !== TEXT_COLOR) {
                data.fill = this.fill;
            }
            return data;
        }

        toNormal(size) {
            var fontSize = this.fontSize ? this.fontSize : TEXT_FONT_SIZE;
            var p = Object.assign({}, this, this.normalPosition(size));
            p.fontSize = fontSize / size.height;
            return new Text(p);
        }

        toAbsolute(size) {
            var p = Object.assign({}, this, this.absolutePosition(size));
            p.fontSize = this.fontSize ? this.fontSize * size.height : TEXT_FONT_SIZE;
            return new Text(p);
        }
    }

    /* ---- Parse rendered cloze divs (core/rslib/src/image_occlusion/imageocclusion.rs) ---- */

    var SHAPE_TYPES = ["rect", "ellipse", "polygon", "text"];

    function parseNumber(value, fallback) {
        var n = parseFloat(value);
        return Number.isFinite(n) ? n : fallback;
    }

    function buildShape(type, props) {
        props = Object.assign({}, props);
        props.left = parseNumber(props.left, 0);
        props.top = parseNumber(props.top, 0);
        props.angle = storedToAngle(props.angle) || 0;
        if (type === "rect") {
            return new Rectangle(Object.assign({}, props, {
                width: parseNumber(props.width, 0),
                height: parseNumber(props.height, 0),
            }));
        }
        if (type === "ellipse") {
            return new Ellipse(Object.assign({}, props, {
                rx: parseNumber(props.rx, 0),
                ry: parseNumber(props.ry, 0),
            }));
        }
        if (type === "polygon") {
            var points = [];
            if (typeof props.points === "string" && props.points !== "") {
                var pairs = props.points.split(" ");
                for (var i = 0; i < pairs.length; i++) {
                    var pair = pairs[i].split(",");
                    if (pair.length === 2) {
                        points.push(new Point({ x: pair[0], y: pair[1] }));
                    }
                }
            }
            if (points.length === 0) {
                points = [new Point({ x: 0, y: 0 })];
            }
            return new Polygon(Object.assign({}, props, { points: points }));
        }
        // text
        var scale = parseNumber(props.scale, 1);
        if (scale === 0) scale = 1;
        var textProps = Object.assign({}, props, { scaleX: scale, scaleY: scale });
        if (props.fs !== undefined && props.fs !== "") {
            textProps.fontSize = parseNumber(props.fs, undefined);
        }
        return new Text(textProps);
    }

    function extractShapeFromRenderedCloze(cloze) {
        var type = cloze.dataset.shape;
        if (type !== "rect" && type !== "ellipse" && type !== "polygon" && type !== "text") {
            return null;
        }
        var props = {
            occludeInactive: cloze.dataset.occludeinactive === "1",
            ordinal: parseInt(cloze.dataset.ordinal || "0", 10),
            left: cloze.dataset.left,
            top: cloze.dataset.top,
            width: cloze.dataset.width,
            height: cloze.dataset.height,
            rx: cloze.dataset.rx,
            ry: cloze.dataset.ry,
            points: cloze.dataset.points,
            text: cloze.dataset.text,
            scale: cloze.dataset.scale,
            fs: cloze.dataset.fontSize,
            angle: cloze.dataset.angle,
        };
        if (cloze.dataset.fill != null) {
            props.fill = cloze.dataset.fill;
        }
        return buildShape(type, props);
    }

    function extractShapesFromRenderedClozes(selector) {
        return Array.prototype.slice.call(document.querySelectorAll(selector)).flatMap(function (cloze) {
            if (cloze && cloze.tagName === "DIV") {
                var shape = extractShapeFromRenderedCloze(cloze);
                return shape ? [shape] : [];
            }
            return [];
        });
    }

    /* ---- Canvas sizing (canvas-scale.ts) ---- */

    function optimumPixelSizeForCanvas(imageSize, containerSize) {
        var width = imageSize.width;
        var height = imageSize.height;
        if (!(width > 0) || !(height > 0)) {
            return { width: 0, height: 0 };
        }
        var pixelScale = window.devicePixelRatio || 1;
        containerSize = {
            width: containerSize.width * pixelScale,
            height: containerSize.height * pixelScale,
        };
        var containerScale = Math.min(containerSize.width / imageSize.width, containerSize.height / imageSize.height);
        width *= containerScale;
        height *= containerScale;
        var maximumPixels = 4096 * 4096;
        var requiredPixels = width * height;
        if (requiredPixels > maximumPixels) {
            var shrinkScale = Math.sqrt(maximumPixels) / Math.sqrt(requiredPixels);
            width *= shrinkScale;
            height *= shrinkScale;
        }
        return {
            width: Math.floor(width),
            height: Math.floor(height),
        };
    }

    /* ---- Review rendering (review.ts) ---- */

    function waitForImage() {
        var image = document.querySelector("#image-occlusion-container img");
        if (!image) {
            return Promise.resolve();
        }
        if (image.complete) {
            return Promise.resolve();
        }
        return new Promise(function (resolve) {
            var done = function () { resolve(); };
            image.addEventListener("load", done, { once: true });
            image.addEventListener("error", done, { once: true });
        });
    }

    function calculateContainerSize(container, img) {
        var compStyle = window.getComputedStyle(container);
        var compMaxWidth = parseFloat(compStyle.getPropertyValue("max-width"));
        var parent = container.parentElement;
        var vw = parent ? parent.clientWidth : document.documentElement.clientWidth;
        var maxWidth = Number.isNaN(compMaxWidth) || compMaxWidth > vw ? vw : compMaxWidth;
        var defaultMaxHeight = document.documentElement.clientHeight * 0.95 - 40;
        var compMaxHeight = parseFloat(compStyle.getPropertyValue("max-height"));
        var maxHeight;
        if (Number.isNaN(compMaxHeight)) {
            maxHeight = Math.max(img.naturalHeight, defaultMaxHeight);
        } else if (compMaxHeight < defaultMaxHeight) {
            maxHeight = compMaxHeight;
        } else {
            maxHeight = Math.max(defaultMaxHeight, Math.min(img.naturalHeight, compMaxHeight));
        }
        var ratio = Math.min(maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
        return { width: img.naturalWidth * ratio, height: img.naturalHeight * ratio };
    }

    var oneTimeSetupDone = false;
    var resizeBound = false;
    var hide = false;
    var lastCanvas = null;
    var lastSetupOptions;

    function warnError(error) {
        if (window.console && console.warn) {
            console.warn("[image-occlusion] setup failed:", error);
        }
    }

    function bindResize() {
        if (resizeBound) return;
        resizeBound = true;
        var timer = null;
        window.addEventListener("resize", function () {
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(function () {
                timer = null;
                setupImageOcclusion(lastSetupOptions);
            }, 150);
        });
    }

    function setupImageOcclusion(setupOptions) {
        lastSetupOptions = setupOptions;
        return waitForImage()
            .then(function () {
                bindResize();
                return new Promise(function (resolve) {
                    window.requestAnimationFrame(function () {
                        setupImageOcclusionInner(setupOptions).then(resolve, function (err) {
                            warnError(err);
                            resolve();
                        });
                    });
                });
            })
            .catch(function (err) {
                warnError(err);
            });
    }

    function setupImageOcclusionInner(setupOptions) {
        return Promise.resolve().then(function () {
            var canvas = document.querySelector("#image-occlusion-canvas");
            var container = document.getElementById("image-occlusion-container");
            if (canvas == null || container == null) {
                return;
            }
            var image = document.querySelector("#image-occlusion-container img");
            if (image == null) {
                container.textContent = "No image to show";
                return;
            }
            if (!image.naturalWidth || !image.naturalHeight) {
                return;
            }

            if (canvas !== lastCanvas) {
                hide = false;
                lastCanvas = canvas;
            }

            // Enforce aspect ratio of image
            if (typeof CSS !== "undefined" && CSS.supports && CSS.supports("aspect-ratio: 1")) {
                container.style.aspectRatio = String(image.naturalWidth / image.naturalHeight);
            } else {
                var containerSize = calculateContainerSize(container, image);
                container.style.width = containerSize.width + "px";
                container.style.height = containerSize.height + "px";
            }

            var measuredWidth = canvas.clientWidth || container.clientWidth || image.naturalWidth;
            var measuredHeight = canvas.clientHeight || container.clientHeight || image.naturalHeight;
            var size = optimumPixelSizeForCanvas(
                { width: image.naturalWidth, height: image.naturalHeight },
                { width: measuredWidth, height: measuredHeight }
            );
            if (!(size.width > 0) || !(size.height > 0)) {
                size = { width: image.naturalWidth, height: image.naturalHeight };
            }
            canvas.width = size.width;
            canvas.height = size.height;

            if (!oneTimeSetupDone) {
                window.addEventListener("keydown", function (event) {
                    var button = document.getElementById("toggle");
                    if (button && button.style.display !== "none" && event.key === "M") {
                        toggleMasks(lastSetupOptions);
                    }
                });
                oneTimeSetupDone = true;
            }

            // setup button for toggle image occlusion
            var button = document.getElementById("toggle");
            if (button) {
                if (document.querySelector('[data-occludeinactive="1"]')) {
                    if (!button.dataset.ioBound) {
                        button.dataset.ioBound = "1";
                        button.addEventListener("click", function () {
                            toggleMasks(lastSetupOptions);
                        });
                    }
                } else {
                    button.style.display = "none";
                }
            }

            drawShapes(canvas, setupOptions && setupOptions.onWillDrawShapes, setupOptions && setupOptions.onDidDrawShapes);
        });
    }

    function drawShapes(canvas, onWillDrawShapes, onDidDrawShapes, allowedShapes) {
        var context = canvas.getContext("2d");
        if (!context) return;
        var size = canvas;
        var filterByAllowedShapes = function (el) {
            return allowedShapes && allowedShapes.length > 0 ? allowedShapes.some(function (s) { return el instanceof s; }) : true;
        };

        var activeShapes = extractShapesFromRenderedClozes(".cloze").filter(filterByAllowedShapes);
        var inactiveShapes = extractShapesFromRenderedClozes(".cloze-inactive").filter(filterByAllowedShapes);
        var highlightShapes = extractShapesFromRenderedClozes(".cloze-highlight").filter(filterByAllowedShapes);
        var properties = getShapeProperties();

        if (onWillDrawShapes) {
            var processed = onWillDrawShapes({
                activeShapes: activeShapes,
                inactiveShapes: inactiveShapes,
                highlightShapes: highlightShapes,
                properties: properties,
            }, context);
            if (processed) {
                activeShapes = processed.activeShapes;
                inactiveShapes = processed.inactiveShapes;
                highlightShapes = processed.highlightShapes;
                properties = processed.properties;
            }
        }

        for (var i = 0; i < activeShapes.length; i++) {
            var shape = activeShapes[i];
            drawShape({
                context: context,
                size: size,
                shape: shape,
                fill: properties.activeShapeColor,
                stroke: properties.activeBorder.color,
                strokeWidth: properties.activeBorder.width,
            });
        }
        for (var j = 0; j < inactiveShapes.length; j++) {
            var inactive = inactiveShapes[j];
            if (!inactive.occludeInactive) continue;
            drawShape({
                context: context,
                size: size,
                shape: inactive,
                fill: inactive.fill !== SHAPE_MASK_COLOR ? inactive.fill : properties.inActiveShapeColor,
                stroke: properties.inActiveBorder.color,
                strokeWidth: properties.inActiveBorder.width,
            });
        }
        for (var k = 0; k < highlightShapes.length; k++) {
            var highlight = highlightShapes[k];
            drawShape({
                context: context,
                size: size,
                shape: highlight,
                fill: properties.highlightShapeColor,
                stroke: properties.highlightShapeBorder.color,
                strokeWidth: properties.highlightShapeBorder.width,
            });
        }

        if (onDidDrawShapes) {
            onDidDrawShapes({
                activeShapes: activeShapes,
                inactiveShapes: inactiveShapes,
                highlightShapes: highlightShapes,
                properties: properties,
            }, context);
        }
    }

    function drawShape(params) {
        var ctx = params.context;
        var size = params.size;
        var fill = params.fill;
        var stroke = params.stroke;
        var strokeWidth = params.strokeWidth;
        var shape = params.shape.toAbsolute(size);

        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = strokeWidth;
        var angle = ((shape.angle || 0) * Math.PI) / 180;

        if (shape instanceof Rectangle) {
            if (angle) {
                ctx.save();
                ctx.translate(shape.left, shape.top);
                ctx.rotate(angle);
                ctx.translate(-shape.left, -shape.top);
            }
            ctx.fillRect(shape.left, shape.top, shape.width, shape.height);
            if (strokeWidth) {
                ctx.strokeRect(shape.left, shape.top, shape.width, shape.height);
            }
            if (angle) { ctx.restore(); }
        } else if (shape instanceof Ellipse) {
            var adjustedLeft = shape.left + shape.rx;
            var adjustedTop = shape.top + shape.ry;
            if (angle) {
                ctx.save();
                ctx.translate(shape.left, shape.top);
                ctx.rotate(angle);
                ctx.translate(-shape.left, -shape.top);
            }
            ctx.beginPath();
            ctx.ellipse(adjustedLeft, adjustedTop, shape.rx, shape.ry, 0, 0, Math.PI * 2, false);
            ctx.closePath();
            ctx.fill();
            if (strokeWidth) {
                ctx.stroke();
            }
            if (angle) { ctx.restore(); }
        } else if (shape instanceof Polygon) {
            var offset = getPolygonOffset(shape);
            ctx.save();
            ctx.translate(offset.x, offset.y);
            ctx.beginPath();
            if (shape.points.length > 0) {
                ctx.moveTo(shape.points[0].x, shape.points[0].y);
                for (var i = 0; i < shape.points.length; i++) {
                    ctx.lineTo(shape.points[i].x, shape.points[i].y);
                }
                ctx.closePath();
                ctx.fill();
                if (strokeWidth) {
                    ctx.stroke();
                }
            }
            ctx.restore();
        } else if (shape instanceof Text) {
            var scaleX = shape.scaleX || 1;
            var scaleY = shape.scaleY || 1;
            var fontSize = Number.isFinite(shape.fontSize) && shape.fontSize > 0 ? shape.fontSize : TEXT_FONT_SIZE;
            ctx.save();
            ctx.font = fontSize + "px " + TEXT_FONT_FAMILY;
            ctx.textBaseline = "top";
            ctx.scale(scaleX, scaleY);
            var lines = String(shape.text == null ? "" : shape.text).split("\n");
            var baseMetrics = ctx.measureText("M");
            var fontHeight = baseMetrics.actualBoundingBoxAscent + baseMetrics.actualBoundingBoxDescent;
            if (!Number.isFinite(fontHeight) || fontHeight <= 0) {
                fontHeight = fontSize;
            }
            var lineHeight = 1.5 * fontHeight;
            var linePositions = [];
            var maxWidth = 0;
            var totalHeight = 0;
            for (var li = 0; li < lines.length; li++) {
                var textMetrics = ctx.measureText(lines[li]);
                linePositions.push({
                    text: lines[li],
                    x: shape.left / scaleX,
                    y: shape.top / scaleY + li * lineHeight,
                    width: textMetrics.width,
                    height: lineHeight,
                });
                if (textMetrics.width > maxWidth) {
                    maxWidth = textMetrics.width;
                }
                totalHeight += lineHeight;
            }
            var left = shape.left / scaleX;
            var top = shape.top / scaleY;
            if (angle) {
                ctx.translate(left, top);
                ctx.rotate(angle);
                ctx.translate(-left, -top);
            }
            ctx.fillStyle = TEXT_BACKGROUND_COLOR;
            ctx.fillRect(left, top, maxWidth + TEXT_PADDING, totalHeight + TEXT_PADDING);
            ctx.fillStyle = shape.fill || "#000";
            for (var lp = 0; lp < linePositions.length; lp++) {
                var line = linePositions[lp];
                ctx.fillText(line.text, line.x, line.y);
            }
            ctx.restore();
        }
    }

    function getPolygonOffset(polygon) {
        var topLeft = topLeftOfPoints(polygon.points);
        return { x: polygon.left - topLeft.x, y: polygon.top - topLeft.y };
    }

    function topLeftOfPoints(points) {
        if (!points || points.length === 0) return { x: 0, y: 0 };
        var top = points[0].y;
        var left = points[0].x;
        for (var i = 0; i < points.length; i++) {
            var point = points[i];
            if (point.y < top) top = point.y;
            if (point.x < left) left = point.x;
        }
        return { x: left, y: top };
    }

    function getShapeProperties() {
        var canvas = document.getElementById("image-occlusion-canvas");
        var computedStyle = window.getComputedStyle(canvas);
        try {
            var activeShapeColor = computedStyle.getPropertyValue("--active-shape-color");
            var inActiveShapeColor = computedStyle.getPropertyValue("--inactive-shape-color");
            var highlightShapeColor = computedStyle.getPropertyValue("--highlight-shape-color");

            var inActiveShapeBorder = computedStyle.getPropertyValue("--inactive-shape-border");
            var inActiveBorder = inActiveShapeBorder.split(" ").filter(function (x) { return x; });
            var inActiveShapeBorderWidth = parseFloat(inActiveBorder[0]);
            var inActiveShapeBorderColor = inActiveBorder[1];

            var activeShapeBorder = computedStyle.getPropertyValue("--active-shape-border");
            var activeBorder = activeShapeBorder.split(" ").filter(function (x) { return x; });
            var activeShapeBorderWidth = parseFloat(activeBorder[0]);
            var activeShapeBorderColor = activeBorder[1];

            var highlightShapeBorder = computedStyle.getPropertyValue("--highlight-shape-border");
            var highlightBorder = highlightShapeBorder.split(" ").filter(function (x) { return x; });
            var highlightShapeBorderWidth = parseFloat(highlightBorder[0]);
            var highlightShapeBorderColor = highlightBorder[1];

            return {
                activeShapeColor: activeShapeColor ? activeShapeColor : "#ff8e8e",
                inActiveShapeColor: inActiveShapeColor ? inActiveShapeColor : SHAPE_MASK_COLOR,
                highlightShapeColor: highlightShapeColor ? highlightShapeColor : "#ff8e8e00",
                activeBorder: {
                    width: !isNaN(activeShapeBorderWidth) ? activeShapeBorderWidth : 1,
                    color: activeShapeBorderColor ? activeShapeBorderColor : "#212121",
                },
                inActiveBorder: {
                    width: !isNaN(inActiveShapeBorderWidth) ? inActiveShapeBorderWidth : 1,
                    color: inActiveShapeBorderColor ? inActiveShapeBorderColor : "#212121",
                },
                highlightShapeBorder: {
                    width: !isNaN(highlightShapeBorderWidth) ? highlightShapeBorderWidth : 1,
                    color: highlightShapeBorderColor ? highlightShapeBorderColor : "#ff8e8e",
                },
            };
        } catch (err) {
            return {
                activeShapeColor: "#ff8e8e",
                inActiveShapeColor: "#ffeba2",
                highlightShapeColor: "#ff8e8e00",
                activeBorder: { width: 1, color: "#212121" },
                inActiveBorder: { width: 1, color: "#212121" },
                highlightShapeBorder: { width: 1, color: "#ff8e8e" },
            };
        }
    }

    function toggleMasks(setupOptions) {
        var canvas = document.getElementById("image-occlusion-canvas");
        if (!canvas) return;
        var context = canvas.getContext("2d");
        if (!context) return;
        hide = !hide;
        context.clearRect(0, 0, canvas.width, canvas.height);
        if (hide) {
            drawShapes(
                canvas,
                setupOptions && setupOptions.onWillDrawShapes,
                setupOptions && setupOptions.onDidDrawShapes,
                [Text]
            );
            return;
        }
        drawShapes(
            canvas,
            setupOptions && setupOptions.onWillDrawShapes,
            setupOptions && setupOptions.onDidDrawShapes
        );
    }

    var imageOcclusionAPI = {
        setup: setupImageOcclusion,
        drawShape: drawShape,
        Ellipse: Ellipse,
        Polygon: Polygon,
        Rectangle: Rectangle,
        Shape: Shape,
        Text: Text,
    };

    var globalObject = typeof window !== "undefined" ? window : globalThis;
    globalObject.anki = globalObject.anki || {};
    globalObject.anki.imageOcclusion = imageOcclusionAPI;
    if (!globalObject.anki.setupImageCloze) {
        globalObject.anki.setupImageCloze = imageOcclusionAPI.setup;
    }
})();
