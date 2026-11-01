#!/usr/bin/env node
// 開発用: コミット時の検査（.githooks）を有効にする。
// npm の prepare は .git が無い場所でも走り、git config は親のリポジトリを書き換えるので、このディレクトリがリポジトリの直下のときだけ行う。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.git')) spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
