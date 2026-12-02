import * as THREE from 'three';
import { GLTFLoader } from '../lib/three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from '../lib/three/examples/jsm/environments/RoomEnvironment.js';
import { getLaptopPose, getMobileLaptopPose, laptopPoses, smoothstep } from './laptop-motion.mjs?v=projects-static';

let screenSource = null;
let updateScreen = null;

// A business condition can call this with a local image URL, or null to clear it.
export async function setLaptopScreenImage(source = null) {
    if (source !== null) {
        if (typeof source !== 'string') throw new TypeError('A screen image must be a URL string or null.');
        const url = new URL(source, document.baseURI);
        if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) {
            throw new Error('Laptop screen images must use a same-origin HTTP(S) URL.');
        }
        source = url.href;
    }
    screenSource = source;
    if (updateScreen) await updateScreen(source);
}

export async function createLaptopRenderer(journey) {
    const sharedStage = journey.querySelector('.laptop-stage');
    const slots = [...journey.querySelectorAll('[data-model-pose]')];
    const homePanel = slots.find(slot => slot.dataset.modelPose === 'home')?.closest('.home-panel');
    const modelRequest = new GLTFLoader().loadAsync(sharedStage.dataset.modelUrl);
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.className = 'laptop-canvas';
    canvas.setAttribute('aria-hidden', 'true');

    const scene = new THREE.Scene();
    const room = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = pmrem.fromScene(room, .04);
    scene.environment = environment.texture;
    scene.environmentIntensity = 1.2;
    pmrem.dispose();
    room.dispose();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x777780, 1.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.5);
    key.position.set(-3, 5, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xe5edff, 1.2);
    fill.position.set(4, 2, -3);
    scene.add(fill);
    const camera = new THREE.PerspectiveCamera(35, 1728 / 1077, .01, 20);
    camera.position.set(0, 0, .6);
    camera.updateMatrixWorld();

    let gltf;
    try {
        gltf = await modelRequest;
    } catch (error) {
        environment.dispose();
        renderer.dispose();
        throw error;
    }
    const model = gltf.scene;
    const hinge = model.getObjectByName('Lid_Hinge');
    const screen = model.getObjectByName('Screen_Surface');
    if (!hinge || !screen?.isMesh) {
        renderer.dispose();
        environment.dispose();
        throw new Error('The laptop model is missing its hinge or screen mesh.');
    }
    model.traverse(object => {
        if (!object.isMesh) return;
        for (const material of [].concat(object.material)) {
            if (material.metalness < .1) material.envMapIntensity = .15;
        }
    });
    // Remove both embedded placeholder maps before applying the selected local example.
    const originalScreen = screen.material;
    const oldTextures = new Set([originalScreen.map, originalScreen.emissiveMap].filter(Boolean));
    const oldImages = new Set([...oldTextures].map(texture => texture.image));
    oldTextures.forEach(texture => texture.dispose());
    oldImages.forEach(image => image?.close?.());
    originalScreen.dispose();
    screen.material = new THREE.MeshBasicMaterial({
        color: 0x090c10, toneMapped: false, side: THREE.DoubleSide
    });
    // Bring the independent screen in front of the exported gasket's solid front face.
    screen.position.y -= .0006;
    scene.add(model);
    sharedStage.append(canvas);
    journey.dataset.modelState = 'ready';
    journey.dataset.screenState = 'blank';

    const bounds = new THREE.Box3();
    const center = new THREE.Vector3();
    const projected = new THREE.Vector3();
    const corners = [];
    model.traverse(object => {
        if (!object.isMesh) return;
        object.geometry.computeBoundingBox();
        const { min, max } = object.geometry.boundingBox;
        for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
            corners.push({ object, point: new THREE.Vector3(x, y, z) });
        }
    });

    function projectedBounds() {
        const result = { left: Infinity, right: -Infinity, top: -Infinity, bottom: Infinity };
        for (const { object, point } of corners) {
            projected.copy(point).applyMatrix4(object.matrixWorld).project(camera);
            result.left = Math.min(result.left, projected.x);
            result.right = Math.max(result.right, projected.x);
            result.bottom = Math.min(result.bottom, projected.y);
            result.top = Math.max(result.top, projected.y);
        }
        return result;
    }
    let state = { enhanced: false, time: 0, mobileTime: null };
    let lastSignature = '';
    let disposed = false;
    let contextLost = false;
    const screenTextures = new Map();
    const textureLoader = new THREE.TextureLoader();
    let imageRequest = 0;
    let transferAnimation = null;
    let pointer = { x: 0, y: 0 };
    let pointerTarget = { x: 0, y: 0 };
    let pointerFrame = 0;

    function draw() {
        if (disposed || contextLost || document.hidden) return;
        let host = sharedStage;
        let pose = getLaptopPose(state.time);
        if (!state.enhanced) {
            host = slots.reduce((closest, slot) => {
                const distance = element => {
                    const rect = element.getBoundingClientRect();
                    return Math.abs(rect.top + rect.height / 2 - window.innerHeight / 2);
                };
                return distance(slot) < distance(closest) ? slot : closest;
            }, slots[0]);
            pose = host.dataset.modelPose === 'projects'
                ? laptopPoses.projects
                : state.mobileTime == null
                    ? (host.dataset.modelPose === 'solutions' && matchMedia('(max-width: 575.98px)').matches
                        ? getMobileLaptopPose(1)
                        : laptopPoses[host.dataset.modelPose])
                    : getMobileLaptopPose(Math.min(state.mobileTime, 1));
        }
        const homeMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 0
            : state.enhanced ? 1 - smoothstep(0, .35, state.time)
                : host.dataset.modelPose === 'home' ? 1 : 0;
        const hostChanged = canvas.parentElement !== host;
        const previousHostPose = hostChanged ? canvas.parentElement?.dataset.modelPose : host.dataset.modelPose;
        const previousRect = hostChanged && canvas.parentElement ? canvas.getBoundingClientRect() : null;
        if (hostChanged) {
            transferAnimation?.cancel();
            host.append(canvas);
            lastSignature = '';
        }
        const rect = host.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > window.innerHeight) return;
        const signature = `${state.enhanced}:${state.enhanced ? state.time : state.mobileTime ?? host.dataset.modelPose}:${rect.width}:${rect.height}:${(pointer.x * homeMotion).toFixed(3)}:${(pointer.y * homeMotion).toFixed(3)}`;
        if (signature === lastSignature) return;
        lastSignature = signature;
        renderer.setSize(rect.width, rect.height, false);
        const designHeight = rect.height / rect.width * 1728;
        hinge.rotation.x = pose.lid;
        model.position.set(0, 0, 0);
        model.scale.setScalar(1);
        model.rotation.set(pose.pitch + pointer.y * homeMotion * .04, pose.yaw + pointer.x * homeMotion * .055, pose.roll, 'YXZ');
        model.updateMatrixWorld(true);
        bounds.setFromObject(model);
        bounds.getCenter(center);
        model.position.copy(center).negate();
        model.updateMatrixWorld(true);
        camera.aspect = rect.width / rect.height;
        camera.zoom = 1;
        camera.clearViewOffset();
        camera.updateProjectionMatrix();
        const unzoomed = projectedBounds();
        camera.zoom = state.enhanced
            ? (pose.width / 1728 * 2) / (unzoomed.right - unzoomed.left)
            : Math.min(1.74 / (unzoomed.right - unzoomed.left), 1.8 / (unzoomed.top - unzoomed.bottom));
        const homeFit = state.enhanced ? 1 - smoothstep(.35, 1.2, state.time) : 0;
        const fittedZoom = Math.min(camera.zoom, 1.96 / (unzoomed.top - unzoomed.bottom));
        camera.zoom += (fittedZoom - camera.zoom) * homeFit;
        camera.updateProjectionMatrix();
        const framed = projectedBounds();
        const targetX = state.enhanced ? pose.x / 1728 * 2 - 1 : 0;
        const targetY = state.enhanced ? 1 - pose.y / designHeight * 2 : 0;
        camera.setViewOffset(rect.width, rect.height,
            ((framed.left + framed.right) / 2 - targetX) * rect.width / 2,
            (targetY - (framed.top + framed.bottom) / 2) * rect.height / 2,
            rect.width, rect.height);
        renderer.render(scene, camera);
        if (previousRect && previousHostPose !== 'projects' && host.dataset.modelPose !== 'projects'
            && !state.enhanced && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const destination = canvas.getBoundingClientRect();
            const base = getComputedStyle(canvas).transform;
            const translateX = previousRect.left - destination.left;
            const translateY = previousRect.top - destination.top;
            transferAnimation = canvas.animate([
                { transform: `translate(${translateX}px, ${translateY}px) ${base === 'none' ? '' : base}`.trim() },
                { transform: base }
            ], { duration: 520, easing: 'cubic-bezier(.22, .61, .36, 1)' });
            transferAnimation.onfinish = () => { transferAnimation = null; };
        }
    }

    function loadScreenTexture(source) {
        if (!screenTextures.has(source)) {
            const pending = textureLoader.loadAsync(source).then(texture => {
                if (disposed) {
                    texture.dispose();
                    return null;
                }
                texture.flipY = false;
                texture.colorSpace = THREE.SRGBColorSpace;
                texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
                renderer.initTexture(texture);
                return texture;
            }).catch(error => {
                screenTextures.delete(source);
                throw error;
            });
            screenTextures.set(source, pending);
        }
        return screenTextures.get(source);
    }

    async function setScreenImage(source) {
        const request = ++imageRequest;
        const texture = source ? await loadScreenTexture(source) : null;
        if (request !== imageRequest || disposed) return;
        const hadImage = Boolean(screen.material.map);
        screen.material.map = texture;
        screen.material.color.set(texture ? 0xffffff : 0x090c10);
        if (hadImage !== Boolean(texture)) screen.material.needsUpdate = true;
        journey.dataset.screenState = texture ? 'image' : 'blank';
        lastSignature = '';
        draw();
    }

    async function preloadScreens() {
        const sources = new Set([...journey.querySelectorAll('[data-screen-image]')]
            .map(button => new URL(button.dataset.screenImage, document.baseURI).href));
        for (const source of sources) {
            await new Promise(resolve => setTimeout(resolve, 100));
            if (disposed) return;
            try {
                await loadScreenTexture(source);
            } catch (error) {
                console.warn('A laptop preview could not be preloaded.', error);
            }
        }
    }

    function dispose() {
        disposed = true;
        cancelAnimationFrame(pointerFrame);
        homePanel?.removeEventListener('pointermove', trackPointer);
        homePanel?.removeEventListener('pointerleave', releasePointer);
        homePanel?.removeEventListener('pointercancel', releasePointer);
        transferAnimation?.cancel();
        imageRequest++;
        const geometries = new Set();
        const materials = new Set();
        const textures = new Set();
        screenTextures.forEach(pending => pending.then(texture => {
            if (texture && !textures.has(texture)) texture.dispose();
        }).catch(() => {}));
        screenTextures.clear();
        model.traverse(object => {
            if (!object.isMesh) return;
            geometries.add(object.geometry);
            for (const material of [].concat(object.material)) {
                materials.add(material);
                for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
            }
        });
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
        const images = new Set([...textures].map(texture => texture.image));
        textures.forEach(texture => texture.dispose());
        images.forEach(image => image?.close?.());
        environment.dispose();
        renderer.dispose();
        updateScreen = null;
    }

    function animatePointer() {
        pointerFrame = 0;
        pointer.x += (pointerTarget.x - pointer.x) * .14;
        pointer.y += (pointerTarget.y - pointer.y) * .14;
        draw();
        if (Math.abs(pointerTarget.x - pointer.x) > .001 || Math.abs(pointerTarget.y - pointer.y) > .001) {
            pointerFrame = requestAnimationFrame(animatePointer);
        }
    }

    function trackPointer(event) {
        if (event.pointerType === 'touch' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const rect = homePanel.getBoundingClientRect();
        pointerTarget.x = Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width * 2 - 1));
        pointerTarget.y = Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height * 2 - 1));
        if (!pointerFrame) pointerFrame = requestAnimationFrame(animatePointer);
    }

    function releasePointer() {
        pointerTarget = { x: 0, y: 0 };
        if (!pointerFrame) pointerFrame = requestAnimationFrame(animatePointer);
    }

    updateScreen = setScreenImage;
    // Let the controller render the model while its first screen image loads.
    setScreenImage(screenSource).catch(error => {
        console.warn('The initial laptop screen image could not be loaded.', error);
    }).then(() => preloadScreens());
    canvas.addEventListener('webglcontextlost', () => {
        contextLost = true;
        journey.dataset.modelState = 'unavailable';
    });
    homePanel?.addEventListener('pointermove', trackPointer, { passive: true });
    homePanel?.addEventListener('pointerleave', releasePointer);
    homePanel?.addEventListener('pointercancel', releasePointer);
    document.addEventListener('visibilitychange', () => { lastSignature = ''; draw(); });
    window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); });
    return { update(nextState) { state = nextState; draw(); } };
}
