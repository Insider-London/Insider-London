<?php
declare(strict_types=1);

// Docker uses this in place of sendmail. Mail exists only in the container's temporary directory.
if (PHP_SAPI !== 'cli') {
    exit(1);
}

$directory = sys_get_temp_dir() . '/enquiry-preview-mail';
umask(0077);
if (!is_dir($directory) && !mkdir($directory, 0700) && !is_dir($directory)) {
    exit(1);
}

$message = stream_get_contents(STDIN);
if ($message === false || $message === '') {
    exit(1);
}

$file = $directory . '/' . bin2hex(random_bytes(12)) . '.eml';
exit(file_put_contents($file, $message, LOCK_EX) === strlen($message) ? 0 : 1);
