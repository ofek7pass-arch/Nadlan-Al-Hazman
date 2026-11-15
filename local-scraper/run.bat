@echo off
rem Runs the local scraper (Yad2 + Madlan) from an Israeli IP. Called by the NadlanYad2Scraper scheduled task every 30 min.
rem Uses the portable node if it exists, otherwise node from PATH.
cd /d "%~dp0"
set "NODE=%USERPROFILE%\tools\node-v20.19.1-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" scraper.js >> scraper.log 2>&1
