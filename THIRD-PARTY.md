# Parts made by others

| Part | Used for | License |
| --- | --- | --- |
| [edge264](https://github.com/tvlabs/edge264), commit `9a9c72e` | Decoding both eyes of a 3D Blu-ray | BSD 3-clause, `tools/disc3d/edge264/LICENSE_BSD.txt` |
| [libudfread](https://code.videolan.org/videolan/libudfread), commit `8394f9d` | Reading disc images | LGPL 2.1 or later, `tools/disc3d/libudfread/COPYING` |
| [three.js](https://threejs.org) | Drawing the theater | MIT |
| [ws](https://github.com/websockets/ws) | Keeping the headsets together | MIT |
| [Node.js](https://nodejs.org) | Runs the theater, included in the Windows download | MIT and others, `licenses/node.txt` in the download |
| [Microsoft Edge WebView2 loader](https://www.nuget.org/packages/Microsoft.Web.WebView2) | The window on Windows, included in the Windows download | `licenses/webview2.txt` in the download |
| [Space Grotesk](https://github.com/floriankarsten/space-grotesk), [Fraunces](https://github.com/undercasetype/Fraunces), [Instrument Sans](https://github.com/Instrument/instrument-sans) | Lettering | SIL Open Font License 1.1, `public/fonts/LICENSES.txt` |

libudfread is built into `disc3d.exe`. Its full source is in `tools/disc3d/libudfread`, and `tools/build-windows.sh` rebuilds the program with any version of it.

[FFmpeg](https://ffmpeg.org) does the converting. It is not part of this project or its download. On Windows the theater fetches the [gyan.dev build](https://www.gyan.dev/ffmpeg/builds/) (GPL 3) the first time it starts. Elsewhere it uses the one that is installed.

## Films in the pictures

Big Buck Bunny, Sintel and Tears of Steel are © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Elephants Dream is © Blender Foundation and Netherlands Media Art Institute, [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/).
