#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")/.."
src=$1
out=$(mktemp -d "${TMPDIR:-/tmp}/kirei-field.XXXXXXXX")
echo "$out"
mkdir -p "$out/src" "$out/home"
cp -R src/field-preview "$out/src/"
cp babel.config.js tsconfig.json "$out/"
node --input-type=module - "$src" "$out" <<'JS'
import fs from 'node:fs'
import {project} from './field-preview/snapshot.mjs'
const [file,out]=process.argv.slice(2)
const write=(path,data)=>fs.writeFileSync(out+'/'+path,JSON.stringify(data))
const {version,build}=JSON.parse(fs.readFileSync('src/field-preview/version.json'))
const {dependencies}=JSON.parse(fs.readFileSync('package.json'))
write('src/field-preview/jobs.json',project(JSON.parse(fs.readFileSync(file))))
write('package.json',{name:'kirei-field',version,private:true,main:'index.js',dependencies:Object.fromEntries(['react','react-native','lucide-react-native','react-native-svg','expo','react-native-safe-area-context'].map(k=>[k,dependencies[k]]))})
write('app.json',{expo:{name:'Kirei Field',slug:'kirei-field',version,newArchEnabled:true,updates:{enabled:false},ios:{bundleIdentifier:'com.kireihq.fieldpreview',buildNumber:String(build)},android:{package:'com.kireihq.fieldpreview',versionCode:build}}})
fs.writeFileSync(out+'/index.js',"import {registerRootComponent} from 'expo';import App from './src/field-preview/App';import React from 'react';import snapshot from './src/field-preview/jobs.json';registerRootComponent(()=>React.createElement(App,{snapshot}))")
JS
cp -cR node_modules "$out/"
cd "$out"
export HOME="$out/home" CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 EXPO_NO_CLIENT_ENV_VARS=1
./node_modules/.bin/tsc --noEmit
for os in ios android; do
 ./node_modules/.bin/expo export --platform "$os" --max-workers 2 --output-dir "dist-$os"
done
