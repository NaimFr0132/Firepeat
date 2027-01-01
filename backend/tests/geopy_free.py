"""Jarak Vincenty WGS84 independen dari PostGIS, untuk memeriksa ST_Distance."""
from math import atan, atan2, cos, radians, sin, sqrt, tan


def geodesic_m(p, q):
    a, f = 6378137.0, 1 / 298.257223563
    b = (1 - f) * a
    L = radians(q[0] - p[0])
    U1, U2 = atan((1 - f) * tan(radians(p[1]))), atan((1 - f) * tan(radians(q[1])))
    lam = L
    for _ in range(100):
        s = sqrt((cos(U2) * sin(lam)) ** 2 + (cos(U1) * sin(U2) - sin(U1) * cos(U2) * cos(lam)) ** 2)
        c = sin(U1) * sin(U2) + cos(U1) * cos(U2) * cos(lam)
        sigma = atan2(s, c)
        sa = cos(U1) * cos(U2) * sin(lam) / s
        ca2 = 1 - sa * sa
        cm = c - 2 * sin(U1) * sin(U2) / ca2 if ca2 else 0
        C = f / 16 * ca2 * (4 + f * (4 - 3 * ca2))
        before, lam = lam, L + (1 - C) * f * sa * (sigma + C * s * (cm + C * c * (2 * cm * cm - 1)))
        if abs(lam - before) < 1e-12:
            break
    u2 = ca2 * (a * a - b * b) / (b * b)
    A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)))
    B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)))
    ds = B * s * (cm + B / 4 * (c * (2 * cm * cm - 1) - B / 6 * cm * (4 * s * s - 3) * (4 * cm * cm - 3)))
    return b * A * (sigma - ds)
