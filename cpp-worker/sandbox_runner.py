import sys
import json
import os
from pathlib import Path
import subprocess
import tempfile
import shutil
import atexit

if __name__ == "__main__":
    payload_str = sys.stdin.read()
    try:
        payload = json.loads(payload_str)
        files = payload.get('files', {})
        main_file = payload.get('mainFile', 'main.cpp')
        
        if not files and 'code' in payload:
            files = {main_file: payload.get('code', '')}
    except json.JSONDecodeError:
        files = {'main.cpp': payload_str}
        main_file = 'main.cpp'
        
    workspace_dir = tempfile.mkdtemp(prefix='qe-cpp-')
    workspace = Path(workspace_dir).resolve()
    atexit.register(shutil.rmtree, workspace, ignore_errors=True)
    os.makedirs(workspace, exist_ok=True)
    
    for file_path, content in files.items():
        if not file_path:
            continue
        candidate = Path(file_path)
        if candidate.is_absolute():
            print('Absolute file paths are not allowed', file=sys.stderr)
            sys.exit(1)
        full_path = (workspace / candidate).resolve()
        try:
            full_path.relative_to(workspace)
        except ValueError:
            print('File path escapes the workspace', file=sys.stderr)
            sys.exit(1)
        if file_path.endswith('/'):
            os.makedirs(full_path, exist_ok=True)
        else:
            os.makedirs(full_path.parent, exist_ok=True)
            with open(full_path, 'w', encoding='utf-8') as f:
                f.write(content or '')
                
    os.chdir(workspace_dir)
    
    # Compile
    compile_cmd = ["g++", "-o", "user_circuit"]
    # Find all cpp files
    cpp_files = []
    for root, dirs, filenames in os.walk('.'):
        for filename in filenames:
            if filename.endswith('.cpp'):
                cpp_files.append(os.path.join(root, filename))
    
    if not cpp_files:
        print("No .cpp files found to compile.", file=sys.stderr)
        sys.exit(1)
        
    compile_cmd.extend(cpp_files)
    compile_cmd.extend(["-I/QuEST/QuEST/include", "-L/QuEST/build/QuEST", "-Wl,-rpath,/QuEST/build/QuEST", "-lQuEST", "-lm"])
    
    compile_proc = subprocess.run(compile_cmd, capture_output=True, text=True)
    if compile_proc.returncode != 0:
        print("Compilation Failed:\n" + compile_proc.stderr, file=sys.stderr)
        sys.exit(1)
        
    env = os.environ.copy()
    env["LD_LIBRARY_PATH"] = "/QuEST/build/QuEST:" + env.get("LD_LIBRARY_PATH", "")
    run_proc = subprocess.run(["./user_circuit"], env=env, capture_output=True, text=True)
    if run_proc.returncode != 0:
        print("Execution Failed:\n" + run_proc.stderr, file=sys.stderr)
        sys.exit(1)
        
    print(run_proc.stdout)
    shutil.rmtree(workspace, ignore_errors=True)
