# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""The 3D artist: words become a picture, the picture a textured 3D model (.glb).

    uv run integrations/jarvis/sculpt.py          # install, about 22 GB of open models
    uv run integrations/jarvis/sculpt.py "a human hand" hand.glb

Everything runs on this computer, in ComfyUI: Z-Image-Turbo paints, BiRefNet cuts out,
MoGe finds the camera, Pixal3D forms the body and its surface. Needs an NVIDIA card with
16 GB. For what a language model cannot describe in coordinates: hands, animals, figures.
"""

import hashlib
import json
import os
import random
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from setup_jarvis import openjarvis_home

COMFY = "https://github.com/Comfy-Org/ComfyUI"
VERSION = "v0.50.0"
PORT = 8188
HUB = "https://huggingface.co/Comfy-Org/{}/resolve/main/{}"
FILES = {  # place in models/: repository, path there, sha256
    "diffusion_models/z_image_turbo_int8_convrot.safetensors": ("z_image_turbo", "split_files/", "be517ebd47c912a5626a588e1aeea43e6be4a43c0cdcd2b48a2a780d9f358635"),
    "text_encoders/qwen_3_4b_fp8_mixed.safetensors": ("z_image_turbo", "split_files/", "72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15"),
    "vae/ae.safetensors": ("z_image_turbo", "split_files/", "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38"),
    "diffusion_models/pixal3d_int8_convrot.safetensors":
        ("Pixal3D", "", "4621eac3b715484f79303c7152af641fe0b2b14f4d0e3d394fd6922d00f955ec"),
    "clip_vision/dino_v3_L_naf_fp32.safetensors":
        ("Pixal3D", "", "4ad2ec4e0879a5b5b04cd97325cc37da954a7b6edca5170b86510f17f2b2290f"),
    "vae/trellis_2_shape_vae_bf16.safetensors":
        ("Pixal3D", "", "de0cb4949a76c59ee5c091a995a69bcc8c51d5aeda939f0c641a50d2a72341f4"),
    "vae/trellis_2_texture_vae_bf16.safetensors":
        ("Pixal3D", "", "714e5ebf094a610e12a8e3b5175c18a62f37f6ea4218acb6073644456b73ab0e"),
    "geometry_estimation/moge_2_vitl_normal_fp16.safetensors":
        ("MoGe", "", "cb1a692d03235671e959e81360d7b4d9f44aefadb1f852d6ca6aa17799d5e31f"),
    "background_removal/birefnet.safetensors":
        ("BiRefNet", "", "9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154"),
}


def node(kind: str, **inputs) -> dict:
    return {"class_type": kind, "inputs": inputs}


def picture_recipe(prompt: str, seed: int) -> dict:
    """The official Z-Image-Turbo workflow of ComfyUI."""
    return {
        "unet": node("UNETLoader", unet_name="z_image_turbo_int8_convrot.safetensors", weight_dtype="default"),
        "clip": node("CLIPLoader", clip_name="qwen_3_4b_fp8_mixed.safetensors", type="lumina2", device="default"),
        "vae": node("VAELoader", vae_name="ae.safetensors"),
        "text": node("CLIPTextEncode", text=prompt, clip=["clip", 0]),
        "none": node("ConditioningZeroOut", conditioning=["text", 0]),
        "empty": node("EmptySD3LatentImage", width=1024, height=1024, batch_size=1),
        "model": node("ModelSamplingAuraFlow", model=["unet", 0], shift=3),
        "paint": node("KSampler", model=["model", 0], seed=seed, steps=8, cfg=1, sampler_name="res_multistep",
                      scheduler="simple", positive=["text", 0], negative=["none", 0], latent_image=["empty", 0], denoise=1),
        "image": node("VAEDecode", samples=["paint", 0], vae=["vae", 0]),
        "save": node("SaveImage", images=["image", 0], filename_prefix="jarvis"),
    }


def body_recipe(image: str, seed: int) -> dict:
    """The official Pixal3D workflow of ComfyUI, without its previews."""
    def sample(model, cond, steps, scheduler="normal", cfg=7.5, latent=None):
        return node("KSampler", model=[model, 0], seed=seed, steps=steps, cfg=cfg, sampler_name="euler", scheduler=scheduler,
                    positive=[cond, 0], negative=[cond, 1], latent_image=latent or [cond, 2], denoise=1)

    return {
        "photo": node("LoadImage", image=image),
        "cutter": node("LoadBackgroundRemovalModel", bg_removal_name="birefnet.safetensors"),
        "mask": node("RemoveBackground", bg_removal_model=["cutter", 0], image=["photo", 0]),
        "crop": node("ImageCropToMask", images=["photo", 0], masks=["mask", 0], width=1024, height=1024, pad_factor=1.1,
                     grow_mask=0, background="#000000"),
        "moge": node("LoadMoGeModel", model_name="moge_2_vitl_normal_fp16.safetensors"),
        "depth": node("MoGeInference", moge_model=["moge", 0], image=["crop", 0], resolution_level=9, fov_x_degrees=0,
                      batch_size=4, force_projection=True, apply_mask=True, refine_steps=3),
        "fov": node("MoGeGeometryToFOV", moge_geometry=["depth", 0], axis="horizontal", unit="degrees"),
        "eyes": node("CLIPVisionLoader", clip_name="dino_v3_L_naf_fp32.safetensors"),
        "cond": node("Pixal3DConditioning", clip_vision_model=["eyes", 0], image=["crop", 0], camera_angle_x=["fov", 0]),
        "unet": node("UNETLoader", unet_name="pixal3d_int8_convrot.safetensors", weight_dtype="default"),
        "shape_vae": node("VAELoader", vae_name="trellis_2_shape_vae_bf16.safetensors"),
        "skin_vae": node("VAELoader", vae_name="trellis_2_texture_vae_bf16.safetensors"),
        # Rough voxels
        "early": node("CFGOverride", model=["unet", 0], cfg=1, start_percent=0.667, end_percent=1),
        "early2": node("RescaleCFG", model=["early", 0], multiplier=0.7),
        "early3": node("ModelSamplingSD3", model=["early2", 0], shift=5),
        "empty": node("EmptyTrellis2LatentStructure", batch_size=1),
        "rough": sample("early3", "cond", 12, latent=["empty", 0]),
        "voxels": node("VaeDecodeStructureTrellis2", samples=["rough", 0], vae=["shape_vae", 0], resolution="32"),
        # The shape, then finer
        "late": node("CFGOverride", model=["unet", 0], cfg=1, start_percent=0.769, end_percent=1),
        "late2": node("RescaleCFG", model=["late", 0], multiplier=0.5),
        "shape": node("Trellis2ShapeStage", positive=["cond", 0], negative=["cond", 1], voxel=["voxels", 0]),
        "shape2": sample("late2", "shape", 20),
        "fine": node("Trellis2UpsampleStage", positive=["shape", 0], negative=["shape", 1], shape_latent=["shape2", 0],
                     vae=["shape_vae", 0], target_resolution=1536),
        "fine2": sample("late2", "fine", 12, "simple"),
        "dense": node("VaeDecodeShapeTrellis", samples=["fine2", 0], vae=["shape_vae", 0]),
        # Colour, metal and roughness
        "skin": node("Trellis2TextureStage", positive=["fine", 0], negative=["fine", 1], shape_latent=["fine2", 0]),
        "skin2": sample("unet", "skin", 12, cfg=1),
        "colors": node("VaeDecodeTextureTrellis", samples=["skin2", 0], vae=["skin_vae", 0], shape_subdivides=["dense", 1]),
        # One closed surface with a texture
        "solid": node("RemeshMesh", mesh=["dense", 0], resolution=768, sign_mode="solid", band=1, project_back=0,
                      fix_poles=False, smooth_iters=20, drop_small_components=0.01, precluster_max_verts=20000000,
                      **{"sign_mode.fill": 20, "sign_mode.qef": False}),
        "light": node("DecimateMesh", mesh=["solid", 0], target_face_count=300000, placement_mode="midpoint"),
        "smooth": node("MeshSmoothNormals", mesh=["light", 0], crease_angle=180),
        "unwrap": node("UnwrapMesh", mesh=["smooth", 0], segmenter="pec", resolution=4096, padding=1, weld_distance=0.0002),
        "bake": node("BakeTextureFromVoxel", mesh=["unwrap", 0], voxel_colors=["colors", 0], texture_size=4096,
                     reference_mesh=["dense", 0]),
        "bumps": node("BakeNormalMapFromMesh", low_poly=["unwrap", 0], high_poly=["solid", 0], resolution=2048,
                      cage_distance=0.05, ignore_backfaces=True),
        "shade": node("BakeAmbientOcclusion", low_poly=["unwrap", 0], high_poly=["solid", 0], resolution=1024, samples=64,
                      max_distance=0.71, strength=1, bias=0.01),
        "dress": node("ApplyTextureToMesh", mesh=["unwrap", 0], base_color=["bake", 0], metallic=["bake", 1],
                      roughness=["bake", 2], occlusion=["shade", 0], normal_map=["bumps", 0]),
        "ready": node("MeshSmoothNormals", mesh=["dress", 0], crease_angle=180),
        "save": node("SaveGLB", mesh=["ready", 0], filename_prefix="jarvis"),
    }


def home() -> Path:
    return openjarvis_home() / "comfyui"


def python() -> Path:
    return home() / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def is_installed() -> bool:
    return python().is_file() and all((home() / "models" / name).is_file() for name in FILES)


def download(url: str, target: Path, digest: str) -> None:
    """With curl, because it takes up a broken download where it stopped."""
    part = target.with_name(target.name + ".part")
    target.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading {target.name}", flush=True)
    subprocess.run(["curl", "-L", "--fail", "--retry", "20", "--retry-all-errors", "-sS", "-C", "-", "-o", str(part), url], check=True)
    with part.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != digest:
            part.unlink()
            sys.exit(f"Unexpected content from {url}")
    part.replace(target)


def install() -> None:
    uv, git = shutil.which("uv"), shutil.which("git")
    if not uv or not git:
        sys.exit("Needs uv and git.")
    if not (home() / "main.py").is_file():
        subprocess.run([git, "clone", "--depth", "1", "--branch", VERSION, COMFY, str(home())], check=True)
    if not python().is_file():
        subprocess.run([uv, "venv", "--python", "3.12", str(home() / ".venv")], check=True)
    pip = [uv, "pip", "install", "--python", str(python())]
    subprocess.run([*pip, "torch", "torchvision", "torchaudio", "--index-url", "https://download.pytorch.org/whl/cu130"], check=True)
    subprocess.run([*pip, "-r", str(home() / "requirements.txt")], check=True)
    for name, (repository, folder, digest) in FILES.items():
        target = home() / "models" / name
        if not target.is_file():
            download(HUB.format(repository, folder + name), target, digest)
    print("Ready.")


def call(path: str, data: dict | None = None) -> dict:
    body = None if data is None else json.dumps(data).encode()
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", body, {"Content-Type": "application/json"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=30) as res:
        return json.load(res)


def cook(recipe: dict, server: subprocess.Popen, seconds: int = 3600) -> Path:
    """Run one recipe and return the file it saved."""
    try:
        key = call("/prompt", {"prompt": recipe})["prompt_id"]
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"ComfyUI refused the recipe: {exc.read().decode(errors='replace')[:1500]}") from None
    until = time.time() + seconds
    while time.time() < until and server.poll() is None:
        time.sleep(1)
        done = call(f"/history/{key}").get(key)
        if not done:
            continue
        if done["status"]["status_str"] != "success":
            wrong = [m[1].get("exception_message", "") for m in done["status"]["messages"] if m[0] == "execution_error"]
            raise RuntimeError(f"ComfyUI failed: {' '.join(wrong)[:1000]}")
        for kind in done["outputs"]["save"].values():
            for file in kind:
                if isinstance(file, dict) and "filename" in file:
                    return home() / "output" / file["subfolder"] / file["filename"]
    raise RuntimeError("ComfyUI did not finish.")


def sculpt(description: str, target: Path) -> Path:
    """Paint what is described, form it, and save target (.glb) and the picture next to it (.png)."""
    prompt = (f"{description}. One single object, complete and fully in the frame, seen slightly from the side and above, "
              "plain light grey background, soft even studio light, no shadow, sharp focus, highly detailed, no text")
    seed = random.randrange(2**31)
    log = (home() / "jarvis.log").open("w", encoding="utf-8")
    server = subprocess.Popen(
        [str(python()), "main.py", "--listen", "127.0.0.1", "--port", str(PORT), "--disable-auto-launch"],
        cwd=home(), stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        for _ in range(180):
            try:
                call("/system_stats")
                break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError(f"ComfyUI does not start, see {home() / 'jarvis.log'}") from None
                time.sleep(1)
        picture = cook(picture_recipe(prompt, seed), server)
        shutil.copy(picture, target.with_suffix(".png"))
        photo = f"jarvis-{seed}.png"
        shutil.copy(picture, home() / "input" / photo)
        shutil.copy(cook(body_recipe(photo, seed), server), target)
    finally:  # gives the graphics card back
        server.terminate()
        server.wait()
        log.close()
    return target


if __name__ == "__main__":
    if len(sys.argv) == 3:
        print(sculpt(sys.argv[1], Path(sys.argv[2]).resolve()))
    else:
        install()
