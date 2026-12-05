# 1v1 Deathmatch

A first-person 1v1 deathmatch shooter that runs in the browser. Built with three.js, it has **no server**: the two players connect directly over WebRTC by swapping a short code.

**Play it at [zrnge.com/1vs1](https://zrnge.com/1vs1/)** · Source: [github.com/zrnge/1vs1](https://github.com/zrnge/1vs1) · Developed by **[ZRNGE](https://zrnge.com)**

## Play

1. Player A clicks **HOST MATCH** and sends the code to player B (Discord, WhatsApp, anything).
2. Player B clicks **JOIN MATCH**, pastes the code, clicks **GENERATE REPLY** and sends the reply back.
3. Player A pastes the reply and clicks **CONNECT**, then **START MATCH**.

First to 15 kills wins, with a 10 minute limit. **PRACTICE VS BOT** lets you play alone against a bot that hears, flanks, takes cover and uses grenades. Practice pauses when you press Esc; online matches keep running.

| Key | Action |
| --- | --- |
| WASD | move |
| Shift | sprint |
| Space | jump |
| C | crouch |
| Left mouse | fire |
| Right mouse | aim down sights |
| R | reload |
| G | frag grenade (hold to cook, release to throw) |
| F | flashbang |
| RMB (while holding a grenade) | underhand lob instead of a full overhand throw |
| 1 / 2 / Q / wheel | switch weapon (M4A1 / M1911) |
| Esc | pause / release mouse |

## Deploy

The site is static files with no build step, and every path is relative, so it works from any sub-folder.

```bash
git init && git add . && git commit -m "1v1 deathmatch"
git branch -M main
git remote add origin https://github.com/zrnge/1vs1.git
git push -u origin main
```

Then go to **Settings → Pages → Source: Deploy from a branch → main / (root)**. Because `zrnge.com` is the custom domain of the account's GitHub Pages user site, a project repo named `1vs1` is served at **https://zrnge.com/1vs1/**. Don't add a `CNAME` file to this repo; the domain is configured on the user site.

To test locally, run `python -m http.server` and open `http://localhost:8000`. ES modules don't load from `file://`.

## Notes

- **Connectivity:** connections use public STUN servers (Google and Cloudflare). Most home connections work. If both players are behind strict or symmetric NAT (some mobile and corporate networks), the connection can fail, because no TURN relay is configured. If you have one, you can add it to `ICE_SERVERS` in `js/net.js`.
- **Hit detection:** each client checks its own shots and is trusted (the shooter's view is favoured). That is fine for playing with friends, but it is not cheat-proof.
- **Assets:** almost everything is generated in code: textures, guns, sounds and the map. The opponent uses the rigged Mixamo `Soldier.glb` from the three.js examples, loaded from the jsdelivr CDN. If it can't load, a procedural soldier is used instead.

## Credits

Game design and development: **ZRNGE** ([zrnge.com](https://zrnge.com)). Built with [three.js](https://threejs.org); the stencil lettering uses the [Black Ops One](https://fonts.google.com/specimen/Black+Ops+One) font from Google Fonts.

## Code layout

| File | Purpose |
| --- | --- |
| `js/main.js` | menus, match flow, game loop |
| `js/net.js` | WebRTC with copy-paste signaling (compressed SDP) |
| `js/world.js`, `js/textures.js` | map, lighting, procedural PBR textures |
| `js/player.js`, `js/physics.js` | movement and collision |
| `js/weapon.js`, `js/gunmodels.js` | viewmodel, firing, recoil, ADS, detailed gun models |
| `js/remote.js`, `js/soldier.js` | opponent interpolation, rigged soldier with IK |
| `js/effects.js`, `js/audio.js`, `js/hud.js` | VFX, synthesized 3D audio, HUD and minimap |
| `js/bot.js`, `js/nav.js` | practice bot (same message interface as a network peer) and its navigation grid / pathfinding |
| `js/grenades.js` | frag and flashbang physics, damage, blinding, trajectory preview |
| `js/murals.js`, `js/logo.js` | weathered stencil markings painted on the map; the shared ZRNGE logo artwork |
| `js/loader.js` | loading screen with real progress, shown before the main menu |
