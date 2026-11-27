<?php
/**
 * Fayz Medical House — Gateway Proxy & Watchdog
 *
 * Forwards requests to the Python backend (server.py) on 127.0.0.1:3000.
 * Ensures server.py is running via PM2 / background daemon.
 * Forwards cookies, headers, and request body transparently.
 */

$port = 3000;

function is_server_alive($port) {
    $fp = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.3);
    if ($fp) {
        fclose($fp);
        return true;
    }
    return false;
}

// Authenticated backend restart strictly via POST + X-Deploy-Token:
// accepts either FMH_DEPLOY_TOKEN env var (>=16 chars) or a fresh (<=120s),
// single-use cryptographic nonce placed OUTSIDE webroot via authenticated SFTP/FTP.
// Hardcoded GET restart and patient-wipe backdoors were removed for production safety.
$is_deploy_restart = false;
if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_SERVER['HTTP_X_DEPLOY_TOKEN'])) {
    $provided = (string)$_SERVER['HTTP_X_DEPLOY_TOKEN'];
    $deploy_secret = getenv('FMH_DEPLOY_TOKEN');
    if (is_string($deploy_secret) && strlen($deploy_secret) >= 16 && hash_equals($deploy_secret, $provided)) {
        $is_deploy_restart = true;
    } else {
        $nonce_file = dirname(__DIR__, 2) . '/.fmh_deploy_nonce';
        if (is_file($nonce_file) && is_readable($nonce_file)) {
            $mtime = @filemtime($nonce_file);
            $expected = trim((string)@file_get_contents($nonce_file));
            if ($mtime !== false && (time() - $mtime) <= 120 && strlen($expected) >= 32 && hash_equals($expected, $provided)) {
                @unlink($nonce_file);
                $is_deploy_restart = true;
            } elseif ($mtime !== false && (time() - $mtime) > 120) {
                @unlink($nonce_file);
            }
        }
    }
}

if ($is_deploy_restart) {
        putenv('PATH=/var/www/s0377/data/node/bin:/var/www/s0377/data/.local/bin:/usr/local/bin:/usr/bin:/bin');
        putenv('HOME=/var/www/s0377/data');
        putenv('PM2_HOME=/var/www/s0377/data/.pm2');

        $pm2 = '/var/www/s0377/data/node/bin/pm2';
        $dir = __DIR__;

        // Graceful termination first (SIGTERM), fallback to SIGKILL
        shell_exec("pkill -15 -f 'server.py 3000' </dev/null >/dev/null 2>&1");
        usleep(400000);
        shell_exec("pkill -9 -f 'server.py 3000' </dev/null >/dev/null 2>&1");
        if (file_exists($pm2)) {
            shell_exec("cd " . escapeshellarg($dir) . " && $pm2 delete fayzcontrol </dev/null >/dev/null 2>&1");
        }
        usleep(500000);

        // Start server.py freshly (detached fds so PHP never hangs)
        if (file_exists($pm2)) {
            shell_exec("cd " . escapeshellarg($dir) . " && $pm2 start server.py --name fayzcontrol --interpreter python3 -- 3000 </dev/null >/dev/null 2>&1");
        } else {
            shell_exec("(cd " . escapeshellarg($dir) . " && nohup python3 server.py 3000 >> server.log 2>&1) </dev/null >/dev/null 2>&1 &");
        }

        $alive = false;
        for ($i = 0; $i < 40; $i++) {
            usleep(250000);
            if (is_server_alive($port)) {
                $alive = true;
                break;
            }
        }
        if (!$alive && trim((string)shell_exec("pgrep -f '[s]erver.py 3000' 2>/dev/null")) === '') {
            shell_exec("(cd " . escapeshellarg($dir) . " && nohup python3 server.py 3000 >> server.log 2>&1) </dev/null >/dev/null 2>&1 &");
            for ($i = 0; $i < 24; $i++) {
                usleep(250000);
                if (is_server_alive($port)) {
                    $alive = true;
                    break;
                }
            }
        }

        header('Content-Type: application/json');
        echo json_encode(['restarted' => true, 'alive' => $alive]);
        exit;
}

// Watchdog: auto-start or recover server.py if down with flock concurrency guard
if (!is_server_alive($port)) {
    $lock_dir = (@is_dir('/var/www/s0377/data/bin-tmp') && @is_writable('/var/www/s0377/data/bin-tmp'))
        ? '/var/www/s0377/data/bin-tmp'
        : sys_get_temp_dir();
    $lock_file = rtrim($lock_dir, '/') . '/fmh_start_' . md5(__DIR__) . '.lock';
    $lock_fp = @fopen($lock_file, 'c');
    $lock_acquired = ($lock_fp !== false) && flock($lock_fp, LOCK_EX | LOCK_NB);

    // Proceed if we acquired the lock, OR if the lock file could not be opened at all
    // (never let a temp-dir / open_basedir restriction silently disable the watchdog).
    if ($lock_acquired || $lock_fp === false) {
        if (!is_server_alive($port)) {
            putenv('PATH=/var/www/s0377/data/node/bin:/var/www/s0377/data/.local/bin:/usr/local/bin:/usr/bin:/bin');
            putenv('HOME=/var/www/s0377/data');
            putenv('PM2_HOME=/var/www/s0377/data/.pm2');

            // If server.py is already booting (DB migrations before socket bind),
            // give it a brief chance to come up before forcing a restart.
            $existing_pid = trim((string)shell_exec("pgrep -f '[s]erver.py 3000' 2>/dev/null"));
            if ($existing_pid !== '') {
                for ($i = 0; $i < 15; $i++) {
                    usleep(200000);
                    if (is_server_alive($port)) break;
                }
            }

            if (!is_server_alive($port)) {
                $pm2 = '/var/www/s0377/data/node/bin/pm2';
                $dir = __DIR__;
                $has_pm2 = file_exists($pm2);
                if ($has_pm2) {
                    // `pm2 start --name fayzcontrol` fails silently if an errored/stopped entry
                    // already exists in PM2, leaving the site stuck in 502. Run PM2 CLI
                    // synchronously (with fds detached) so cold daemon startup completes cleanly.
                    shell_exec(
                        "cd " . escapeshellarg($dir)
                        . " && ($pm2 restart fayzcontrol || ($pm2 delete fayzcontrol; $pm2 start server.py --name fayzcontrol --interpreter python3 -- 3000)) </dev/null >/dev/null 2>&1"
                    );
                } else {
                    shell_exec(
                        "(cd " . escapeshellarg($dir)
                        . " && nohup python3 server.py 3000 >> server.log 2>&1) </dev/null >/dev/null 2>&1 &"
                    );
                }

                for ($i = 0; $i < 25; $i++) {
                    usleep(200000);
                    if (is_server_alive($port)) break;
                }

                // Fallback to direct nohup if PM2 failed to launch server.py
                if (!is_server_alive($port)) {
                    if ($has_pm2 && trim((string)shell_exec("pgrep -f '[s]erver.py 3000' 2>/dev/null")) === '') {
                        shell_exec(
                            "(cd " . escapeshellarg($dir)
                            . " && nohup python3 server.py 3000 >> server.log 2>&1) </dev/null >/dev/null 2>&1 &"
                        );
                    }
                    for ($i = 0; $i < 20; $i++) {
                        usleep(200000);
                        if (is_server_alive($port)) break;
                    }
                }
            }
        }
        if ($lock_fp !== false) {
            flock($lock_fp, LOCK_UN);
            fclose($lock_fp);
        }
    } else {
        // Another request is already starting the backend; wait briefly instead of immediate 502
        fclose($lock_fp);
        for ($i = 0; $i < 40; $i++) {
            usleep(200000);
            if (is_server_alive($port)) break;
        }
    }
}

// Fallback headers helper
if (!function_exists('getallheaders')) {
    function getallheaders() {
        $headers = [];
        foreach ($_SERVER as $name => $value) {
            if (substr($name, 0, 5) == 'HTTP_') {
                $header_name = str_replace(' ', '-', ucwords(strtolower(str_replace('_', ' ', substr($name, 5)))));
                $headers[$header_name] = $value;
            } elseif (in_array(strtolower($name), ['content_type', 'content_length'])) {
                $header_name = str_replace(' ', '-', ucwords(strtolower(str_replace('_', ' ', $name))));
                $headers[$header_name] = $value;
            }
        }
        return $headers;
    }
}

$uri = $_SERVER['REQUEST_URI'];
$target_url = 'http://127.0.0.1:' . $port . $uri;

$ch = curl_init($target_url);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_HEADER, true);
curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $_SERVER['REQUEST_METHOD']);
curl_setopt($ch, CURLOPT_TIMEOUT, 60);

// Determine client IP: trust REMOTE_ADDR directly unless coming through local Nginx reverse proxy
$remote_addr = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';
if (in_array($remote_addr, ['127.0.0.1', '::1'], true) && !empty($_SERVER['HTTP_X_REAL_IP'])) {
    $client_ip = trim($_SERVER['HTTP_X_REAL_IP']);
} else {
    $client_ip = trim($remote_addr);
}
$is_https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower($_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https');

$forward_headers = [
    'X-Real-IP: ' . $client_ip,
    'X-Forwarded-For: ' . $client_ip,
    'X-Forwarded-Proto: ' . ($is_https ? 'https' : 'http')
];

foreach (getallheaders() as $name => $value) {
    $lower = strtolower($name);
    if (in_array($lower, ['host', 'content-length', 'connection', 'x-real-ip', 'x-forwarded-for', 'x-forwarded-proto'])) continue;
    $forward_headers[] = "$name: $value";
}
curl_setopt($ch, CURLOPT_HTTPHEADER, $forward_headers);

// Body
$input = file_get_contents('php://input');
if (!empty($input) || in_array($_SERVER['REQUEST_METHOD'], ['POST', 'PUT', 'PATCH'])) {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $input);
}

$response = curl_exec($ch);
$http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$header_size = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
$curl_error = curl_error($ch);
curl_close($ch);

if ($response === false) {
    http_response_code(502);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'error' => 'Backend starting up or unreachable',
        'details' => $curl_error
    ]);
    exit;
}

$res_headers = substr($response, 0, $header_size);
$res_body = substr($response, $header_size);

http_response_code($http_code);

foreach (explode("\r\n", $res_headers) as $h) {
    if (empty($h) || stripos($h, 'Transfer-Encoding:') === 0 || stripos($h, 'Connection:') === 0) continue;
    if (stripos($h, 'Set-Cookie:') === 0) {
        header($h, false);
    } else {
        header($h, true);
    }
}

echo $res_body;
