# Quest 3D Theater

Watch 3D films together on Meta Quest headsets. The films stay on your computer and are streamed over your home Wi-Fi. There is nothing to install on the headsets: they open a page in their own browser.

Up to four people sit side by side in the same theater. Everyone sees the same moment of the film, and when one person pauses or jumps, it happens for all.

![The window on the computer, Ciru look](docs/window-ciru.jpg)

There are two looks, and you can switch between them at any time.

| Ciru | Plain |
| --- | --- |
| ![Seat in the Ciru theater](docs/seat-ciru.jpg) | ![Seat in the plain theater](docs/seat-plain.jpg) |
| ![Entrance to the Ciru theater](docs/door-ciru.jpg) | ![Entrance to the plain theater](docs/door-plain.jpg) |

## Start it on Windows

1. Download `Quest-3D-Theater-…-windows.zip` from [Releases](../../releases/latest) and unpack it.
2. Open `Theater.exe`. The program is not signed, so Windows may warn you first: choose **More info**, then **Run anyway**.
3. When Windows asks about network access, choose **Allow**. If you miss the question, the window shows a **Let them in** button.
4. Put films in the folder shown in the window (`Videos\Theater`, or choose another).
5. In each headset, open the browser and go to the address shown on the screen. The first time, the headset warns that the page is not private, because your computer made its own certificate. Choose **Advanced**, then **Proceed**.
6. Pick a seat and sit down.

The first start fetches the video converter, FFmpeg (264 MB). The theater runs only while its window is open.

## The window

- Click a name on a seat to change it. An empty seat is not offered to the headsets.
- Films are made ready one after another. You see how far the current one is, how fast it goes, how long it still takes and what comes next.
- Play, pause and jump from here as well as from a headset.
- Under each seat it says whether that person is watching, still loading, or on Wi-Fi that is too slow.
- Once a film is ready, you can delete the original to free up space.

In the headset, point at the panel to choose a film, jump, change the size of the screen, dim the theater, or hide it and keep only the screen.

## Films

Most video files work: MKV, MP4, AVI, MOV, TS, WebM and others, flat or in 3D (side by side or over-under). The 3D kind is recognised from the file and its name. If it guesses wrong, change it in the window.

- **3D Blu-ray:** a copy of the disc as an `.iso` or a `BDMV` folder is converted with the full picture for each eye. This works in the Windows download only. Discs that are still encrypted are refused.
- **Quality:** when the headset can already play the picture, it is copied unchanged. Otherwise it is converted at high quality, on an AMD or NVIDIA graphics card when possible.
- **HDR** films are converted to normal range. Sound becomes stereo.
- Each film is converted once and saved next to the original.

## Linux and Mac

You need [Node.js](https://nodejs.org) 22 or newer, FFmpeg, and Chrome, Chromium or Edge for the window.

```
git clone https://github.com/ciru-ai/quest-3d-theater
cd quest-3d-theater
npm install
npm start
```

## Good to know

- Tested on Windows 11 and Linux, with desktop Chrome standing in for the headsets. This version has not been tried in a real headset yet, on a Mac, or with an NVIDIA card. Reports are welcome.
- Anyone on your home network can open the theater and control the film. Names, folders and files can only be changed on the computer.
- Apart from fetching FFmpeg once, the theater does not use the internet.
- Use a 5 GHz or 6 GHz Wi-Fi network, with the computer on a cable if you can.
- Settings are kept in `%LOCALAPPDATA%\Quest 3D Theater` on Windows, `~/.local/share/quest-3d-theater` on Linux and `~/Library/Application Support/Quest 3D Theater` on a Mac.

## Build the Windows download

On Linux, run `tools/build-windows.sh`. It fetches the exact tool versions it needs, checks them, and writes the zip to `build/`.

## License

[MIT](LICENSE), except for the Ciru name and logo. Parts made by others are listed in [THIRD-PARTY.md](THIRD-PARTY.md), with credits for the films in the pictures.

Not affiliated with Meta. Meta Quest is a trademark of Meta Platforms, Inc.
