import * as THREE from 'three';

const stage = document.querySelector('#pointer-stage');
if (stage) {
    const pointerBoundary = stage.parentElement;
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
    camera.position.z = 5;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.setAttribute('aria-hidden', 'true');
    stage.append(renderer.domElement);

    const loader = new THREE.TextureLoader();
    const framePaths = [
        ['frameOne', '/images/walk/dog-walk-1.png'],
        ['frameTwo', '/images/walk/dog-walk-2.png'],
        ['frameThree', '/images/walk/dog-walk-3.png'],
        ['frameFour', '/images/walk/dog-walk-4.png']
    ].map(([key, fallback]) => stage.dataset[key] || new URL(fallback, document.baseURI).href);
    const sourceFrames = await Promise.all(framePaths.map(path => loader.loadAsync(path)));
    sourceFrames.forEach(texture => { texture.colorSpace = THREE.SRGBColorSpace; });

    const textures = [sourceFrames[0], sourceFrames[1], sourceFrames[2], sourceFrames[3], sourceFrames[2], sourceFrames[1]];
    const spriteMaterial = new THREE.MeshBasicMaterial({ map: textures[0], transparent: true, depthWrite: false });
    const dog = new THREE.Mesh(new THREE.PlaneGeometry(3 * 287 / 731, 3), spriteMaterial);
    dog.scale.setScalar(.5);
    scene.add(dog);

    const pointer = new THREE.Vector2();
    const position = new THREE.Vector2();
    const velocity = new THREE.Vector2();
    const direction = new THREE.Vector2();
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const maxSpeed = 4.2;
    const acceleration = 12;
    let width = 1;
    let height = 1;
    let previousTime = 0;
    let activeFrame = 0;
    let animationFrame = 0;

    function resize() {
        const rect = stage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        width = rect.width / 100;
        height = rect.height / 100;
        camera.left = -width / 2;
        camera.right = width / 2;
        camera.top = height / 2;
        camera.bottom = -height / 2;
        camera.updateProjectionMatrix();
        renderer.setSize(rect.width, rect.height, false);
    }
    function movePointer(event) {
        if (event.pointerType === 'touch' || reducedMotion.matches) return;
        const rect = stage.getBoundingClientRect();
        pointer.set(((event.clientX - rect.left) / rect.width - .5) * width,
            (.5 - (event.clientY - rect.top) / rect.height) * height);
    }
    function animate(time) {
        const delta = Math.min((time - (previousTime || time)) / 1000, .05);
        previousTime = time;
        direction.subVectors(pointer, position);
        if (direction.lengthSq() > .0001 && !reducedMotion.matches) {
            velocity.addScaledVector(direction.normalize(), acceleration * delta);
            if (velocity.length() > maxSpeed) velocity.setLength(maxSpeed);
        } else {
            velocity.multiplyScalar(Math.exp(-8 * delta));
        }
        position.addScaledVector(velocity, delta);
        if (direction.lengthSq() > .0001 && !reducedMotion.matches) {
            const targetAngle = Math.atan2(direction.x, -direction.y);
            const angleDelta = Math.atan2(Math.sin(targetAngle - dog.rotation.z), Math.cos(targetAngle - dog.rotation.z));
            dog.rotation.z += angleDelta * (1 - Math.exp(-9 * delta));
        }
        dog.position.set(position.x, position.y, 0);
        const frame = reducedMotion.matches ? 0 : Math.floor(time / 120) % textures.length;
        if (frame !== activeFrame) {
            spriteMaterial.map = textures[frame];
            spriteMaterial.needsUpdate = true;
            activeFrame = frame;
        }
        renderer.render(scene, camera);
        animationFrame = requestAnimationFrame(animate);
    }

    new ResizeObserver(resize).observe(stage);
    pointerBoundary.addEventListener('pointermove', movePointer, { passive: true });
    pointerBoundary.addEventListener('pointerleave', () => pointer.set(0, 0));
    const visibilityObserver = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && !animationFrame) {
            previousTime = 0;
            animationFrame = requestAnimationFrame(animate);
        } else if (!entry.isIntersecting) {
            cancelAnimationFrame(animationFrame);
            animationFrame = 0;
        }
    });
    visibilityObserver.observe(stage);
    window.addEventListener('pagehide', () => {
        visibilityObserver.disconnect();
        cancelAnimationFrame(animationFrame);
        renderer.dispose();
        dog.geometry.dispose();
        spriteMaterial.dispose();
        new Set(textures).forEach(texture => texture.dispose());
    }, { once: true });
    resize();
}
