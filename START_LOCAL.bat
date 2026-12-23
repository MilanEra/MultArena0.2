@echo off
cd /d "%~dp0"
echo Starting MultArena local preview...
echo Open http://localhost:8000 in your browser.
py -m http.server 8000 2>nul || python -m http.server 8000
pause
