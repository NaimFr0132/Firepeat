// Dijalankan sebelum halaman digambar agar tema tidak berkedip. Tema awal terang.
document.documentElement.dataset.theme = localStorage.getItem("firepeat-theme") === "dark" ? "dark" : "light";
