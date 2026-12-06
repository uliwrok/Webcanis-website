import { smoothstep, getLaptopSceneTime, getLaptopPlayback } from './laptop-motion.mjs?v=projects-static';
import './process.js?v=process-centered-20261205';
import { initializeSolutions } from './solutions.js';

const navigation = document.getElementById('main-navigation');
const header = navigation?.closest('.site-header');
const about = document.getElementById('nosotros');
const brand = header?.querySelector('.navbar-brand');
const home = document.querySelector('.home-panel');

if (header && about && brand) {
    let themeFrame = 0;
    function updateHeaderTheme() {
        themeFrame = 0;
        const logo = brand.getBoundingClientRect();
        const section = about.getBoundingClientRect();
        const midpoint = logo.top + logo.height / 2;
        header.classList.toggle('is-over-dark', section.top <= midpoint && midpoint < section.bottom);
        if (home && !home.closest('.story-ready')) {
            const bounds = home.getBoundingClientRect();
            header.classList.toggle('is-over-home', bounds.top <= midpoint && midpoint < bounds.bottom);
        }
    }
    function scheduleHeaderTheme() {
        if (!themeFrame) themeFrame = requestAnimationFrame(updateHeaderTheme);
    }
    window.addEventListener('scroll', scheduleHeaderTheme, { passive: true });
    window.addEventListener('resize', scheduleHeaderTheme);
    window.addEventListener('pageshow', scheduleHeaderTheme);
    scheduleHeaderTheme();
}

navigation?.addEventListener('click', (event) => {
    if (event.target.closest('a') && window.matchMedia('(max-width: 991.98px)').matches) {
        bootstrap.Collapse.getOrCreateInstance(navigation, { toggle: false }).hide();
    }
});

const projectToggles = [...document.querySelectorAll('.project-toggle')];
function setProjectExpanded(toggle, open) {
    projectToggles.forEach(item => {
        const selected = item === toggle && open;
        const panel = document.getElementById(item.getAttribute('aria-controls'));
        item.setAttribute('aria-expanded', String(selected));
        item.closest('.project-example').classList.toggle('is-open', selected);
        panel.setAttribute('aria-hidden', String(!selected));
        panel.inert = !selected;
    });
}

if (window.matchMedia('(max-width: 1099.98px), (hover: none)').matches) {
    projectToggles.forEach(toggle => toggle.addEventListener('click', () => {
        setProjectExpanded(toggle, toggle.getAttribute('aria-expanded') !== 'true');
    }));
} else {
    projectToggles.forEach(toggle => {
        const card = toggle.closest('.project-example');
        let pointerInside = false;
        const sync = () => setProjectExpanded(toggle, pointerInside || toggle.matches(':focus-visible'));
        card.addEventListener('pointerenter', event => {
            if (event.pointerType === 'touch') return;
            pointerInside = true;
            sync();
        });
        card.addEventListener('pointerleave', event => {
            if (event.pointerType === 'touch') return;
            pointerInside = false;
            sync();
        });
        toggle.addEventListener('focus', sync);
        toggle.addEventListener('blur', sync);
    });
}

// Enhance only when all three desktop compositions fit. Native scrolling is never intercepted.
const journey = document.querySelector('.showcase-journey');
if (journey) {
    const panels = [...journey.querySelectorAll('.story-panel')];
    let laptop = null;
    const desktop = window.matchMedia('(min-width: 1100px) and (min-height: 680px)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sectionIds = panels.map(panel => panel.id);
    const stops = [0, 1.3 / 3, 2.3 / 3];
    let markers = [];
    let enabled = false;
    let scrollRange = 1;
    let framePending = false;
    let visualTime = 0;
    let targetTime = 0;
    let playbackFrame = 0;

    function paint(time) {
        header?.classList.toggle('is-over-home', time < 1.2);
        visualTime = time;
        journey.dataset.sceneTime = time.toFixed(3);
        const visibility = [
            1 - smoothstep(.35, .95, time),
            smoothstep(.9, 1.2, time) * (1 - smoothstep(1.55, 1.95, time)),
            smoothstep(1.9, 2.2, time) * (1 - smoothstep(2.65, 3, time))
        ];
        const active = visibility.indexOf(Math.max(...visibility));
        panels.forEach((panel, index) => {
            const opacity = visibility[index];
            panel.style.setProperty('--scene-opacity', opacity.toFixed(4));
            panel.style.setProperty('--scene-blur', `${((1 - opacity) * 12).toFixed(2)}px`);
            panel.style.visibility = opacity < .005 ? 'hidden' : 'visible';
            panel.inert = index !== active || opacity < .15;
            panel.classList.toggle('is-active', !panel.inert);
        });
        laptop?.update({ enhanced: true, time });
    }

    function render() {
        framePending = false;
        if (!enabled) {
            cancelAnimationFrame(playbackFrame);
            playbackFrame = 0;
            visualTime = targetTime = 0;
            const journeyTop = journey.getBoundingClientRect().top;
            const scrollPosition = -journeyTop;
            const mobileTime = reducedMotion.matches ? null : panels.slice(1).reduce((time, panel) => {
                const start = panel.getBoundingClientRect().top - journeyTop;
                return time + smoothstep(start - innerHeight * .75, start + innerHeight * .25, scrollPosition);
            }, 0);
            laptop?.update({ enhanced: false, time: 0, mobileTime });
            return;
        }
        const rect = journey.getBoundingClientRect();
        const next = getLaptopSceneTime(-rect.top / scrollRange * 3);
        const offscreen = rect.bottom < 0 || rect.top > innerHeight;
        if (next === targetTime && (!offscreen || (!playbackFrame && visualTime === next))) {
            paint(visualTime);
            return;
        }
        targetTime = next;
        cancelAnimationFrame(playbackFrame);
        playbackFrame = 0;
        if (offscreen) {
            paint(next);
            return;
        }
        const from = visualTime;
        const start = performance.now();
        // Once triggered, finish the pose and text transition without further scroll events.
        function tick(now) {
            const frame = getLaptopPlayback(from, next, now - start);
            paint(frame.time);
            playbackFrame = frame.done ? 0 : requestAnimationFrame(tick);
        }
        playbackFrame = requestAnimationFrame(tick);
    }

    function scheduleRender() {
        if (!framePending) {
            framePending = true;
            requestAnimationFrame(render);
        }
    }

    function alignHash() {
        if (!enabled) return;
        const marker = markers.find(item => `#${item.id}` === window.location.hash);
        if (marker) {
            // Land on the fully readable part of a scene, including direct links and browser Back.
            window.scrollTo({ top: window.scrollY + journey.getBoundingClientRect().top + marker.offsetTop, behavior: 'instant' });
            scheduleRender();
        }
    }

    function configure() {
        const shouldEnable = desktop.matches && !reducedMotion.matches;
        if (shouldEnable !== enabled) {
            enabled = shouldEnable;
            journey.classList.toggle('story-ready', enabled);
            if (enabled) {
                markers = panels.map((panel, index) => {
                    panel.removeAttribute('id');
                    const marker = document.createElement('div');
                    marker.id = sectionIds[index];
                    marker.className = 'story-marker';
                    marker.setAttribute('aria-hidden', 'true');
                    journey.append(marker);
                    return marker;
                });
            } else {
                markers.forEach(marker => marker.remove());
                markers = [];
                panels.forEach((panel, index) => {
                    panel.id = sectionIds[index];
                    panel.inert = false;
                    panel.removeAttribute('style');
                    panel.classList.remove('is-active');
                });
            }
        }
        if (enabled) {
            scrollRange = Math.max(1, journey.offsetHeight - window.innerHeight);
            markers.forEach((marker, index) => { marker.style.top = `${scrollRange * stops[index]}px`; });
        }
        render();
    }

    window.addEventListener('scroll', scheduleRender, { passive: true });
    window.addEventListener('resize', configure);
    window.addEventListener('hashchange', alignHash);
    window.addEventListener('load', alignHash);
    document.addEventListener('click', (event) => {
        const anchor = event.target.closest('a[href^="#"]');
        if (!enabled || !anchor || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        if (markers.some(marker => `#${marker.id}` === anchor.hash)) {
            event.preventDefault();
            if (window.location.hash !== anchor.hash) history.pushState(null, '', anchor.hash);
            alignHash();
        }
    });
    desktop.addEventListener('change', configure);
    reducedMotion.addEventListener('change', configure);
    window.addEventListener('pagehide', () => {
        cancelAnimationFrame(playbackFrame);
        playbackFrame = 0;
        if (enabled) paint(targetTime);
    });
    configure();
    requestAnimationFrame(alignHash);
        import('./laptop-model.js?v=home-parallax')
        .then(async module => {
            await initializeSolutions(module.setLaptopScreenImage);
            return module.createLaptopRenderer(journey);
        })
        .then(renderer => { laptop = renderer; scheduleRender(); })
        .catch(error => {
            journey.dataset.modelState = 'unavailable';
            console.error('Laptop preview could not be loaded.', error);
        });
}
