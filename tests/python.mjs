// The Python that runs the app in the browser checks. VIDEO_REVIEW_PYTHON goes first. On Windows, a Python 3.13 installed
// for this user is found without being on the PATH.
import {existsSync} from 'node:fs';
import {join} from 'node:path';

const installed=process.platform==='win32'&&process.env.LOCALAPPDATA?join(process.env.LOCALAPPDATA,'Programs/Python/Python313/python.exe'):'';
export const PYTHON=process.env.VIDEO_REVIEW_PYTHON||(process.platform!=='win32'?'python3':existsSync(installed)?installed:'python');
