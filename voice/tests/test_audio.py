import unittest

from mirror_voice.audio import chime, find_usb_mic

CARDS = """ 0 [Headphones     ]: bcm2835_headpho - bcm2835 Headphones
                      bcm2835 Headphones
 1 [vc4hdmi0       ]: vc4-hdmi - vc4-hdmi-0
                      vc4-hdmi-0
 2 [Device         ]: USB-Audio - USB PnP Sound Device
                      C-Media Electronics Inc. USB PnP Sound Device at usb-0000:01:00.0-1.3, full speed
"""


class AudioTest(unittest.TestCase):
    def test_finds_usb_mic(self):
        self.assertEqual(find_usb_mic(CARDS), "plughw:CARD=Device,DEV=0")

    def test_no_usb_mic(self):
        self.assertIsNone(find_usb_mic(CARDS.split(" 2 [")[0]))

    def test_mic_control(self):
        from mirror_voice.audio import mic_control
        self.assertEqual(mic_control("Simple mixer control 'Mic',0\nSimple mixer control 'Auto Gain Control',0"), "Mic")
        self.assertEqual(mic_control("Simple mixer control 'Headphone',0\nSimple mixer control 'Capture',0"), "Capture")
        self.assertIsNone(mic_control("Simple mixer control 'Headphone',0"))

    def test_chime_is_short_pcm(self):
        pcm = chime(24000)
        self.assertEqual(len(pcm) % 2, 0)
        self.assertLess(len(pcm) / 2 / 24000, 0.3)


if __name__ == "__main__":
    unittest.main()
