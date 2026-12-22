@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Game Life Studio
echo.
echo   正在启动 Game Life Studio（仅本机可访问的编辑与发布工具）...
echo   浏览器会自动打开 http://127.0.0.1:8765/
echo   仅浏览站点不需要启动本程序：直接打开线上链接或 site\index.html 即可。
echo.
python tools\studio.py
if errorlevel 1 (
    echo.
    echo   启动失败：请确认已安装 Python 3.11+ 并已执行 pip install -r requirements.txt
    pause
)
