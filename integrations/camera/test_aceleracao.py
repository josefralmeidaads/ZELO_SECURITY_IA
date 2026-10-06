"""A fila de vídeo e o aparelho do YOLO, pela placa que a máquina tem."""

from integrations.camera.aceleracao import (
    escolher_aparelho,
    forma_de_entrada,
    ler_fabricantes,
    ordem_dos_codificadores,
    ordem_dos_decodificadores,
)


def test_a_marca_sai_do_id_pci_e_o_que_nao_e_pci_nao_e_placa():
    assert ler_fabricantes(
        [
            r"PCI\VEN_8086&DEV_9A49&SUBSYS_0A701028",
            r"pci\ven_10de&dev_2f04",
            r"root\parsecvda",
            "",
        ]
    ) == {"intel", "nvidia"}
    assert ler_fabricantes([r"PCI\VEN_1002&DEV_699F"]) == {"amd"}


def test_notebook_so_com_intel_nao_tenta_o_decodificador_da_nvidia():
    # O `hevc_cuvid` sem NVIDIA falhava em cada pacote (defeito A1).
    assert ordem_dos_decodificadores({"intel"}, "auto") == ("hevc_d3d11va", "hevc_qsv", "hevc")
    assert ordem_dos_codificadores({"intel"}, "auto") == ("h264_qsv", "h264_mf", "libx264")


def test_com_nvidia_o_de_sempre_vem_primeiro():
    assert ordem_dos_decodificadores({"nvidia"}, "auto")[0] == "hevc_cuvid"
    assert ordem_dos_codificadores({"nvidia"}, "gpu")[0] == "h264_nvenc"
    # Notebook com as duas (Optimus): a NVIDIA, depois o Windows, depois a Intel.
    assert ordem_dos_decodificadores({"nvidia", "intel"}, "auto") == (
        "hevc_cuvid",
        "hevc_d3d11va",
        "hevc_qsv",
        "hevc",
    )


def test_sem_placa_ou_com_video_no_processador_e_so_software():
    assert ordem_dos_decodificadores(set(), "auto") == ("hevc",)
    assert ordem_dos_codificadores(set(), "auto") == ("libx264",)
    assert ordem_dos_decodificadores({"nvidia"}, "cpu") == ("hevc",)
    assert ordem_dos_codificadores({"intel"}, "cpu") == ("libx264",)


def test_sem_saber_a_marca_tenta_todos_e_termina_no_processador():
    fila = ordem_dos_decodificadores(None, "auto")
    assert fila[0] == "hevc_cuvid" and fila[-1] == "hevc" and "hevc_d3d11va" in fila
    assert ordem_dos_codificadores(None, "auto")[-1] == "libx264"


def test_o_yolo_so_vai_sozinho_para_a_placa_intel():
    iris = {"CPU": "11th Gen Intel(R) Core(TM) i5-1135G7", "GPU": "Intel(R) Iris(R) Xe Graphics (iGPU)"}
    assert escolher_aparelho(iris) == "GPU"
    # A RTX aparece como `GPU` (OpenCL), mas a NVIDIA é do CUDA.
    rtx = {"CPU": "13th Gen Intel(R) Core(TM) i5-13400F", "GPU": "NVIDIA GeForce RTX 5070 (dGPU)"}
    assert escolher_aparelho(rtx) == "CPU"
    # Com as duas, a Intel — mesmo não sendo a primeira.
    duas = {"CPU": "x", "GPU.0": "NVIDIA GeForce MX450 (dGPU)", "GPU.1": "Intel(R) Iris(R) Xe Graphics (iGPU)"}
    assert escolher_aparelho(duas) == "GPU.1"


def test_o_aparelho_pedido_a_mao_vale_e_a_emulacao_sem_placa_fica_no_processador():
    rtx = {"CPU": "x", "GPU": "NVIDIA GeForce RTX 5070 (dGPU)"}
    assert escolher_aparelho(rtx, pedido="GPU") == "GPU"
    assert escolher_aparelho(rtx, pedido="GPU.3") == "CPU"
    iris = {"CPU": "x", "GPU": "Intel(R) Iris(R) Xe Graphics (iGPU)"}
    assert escolher_aparelho(iris, sem_placa=True) == "CPU"


def test_a_forma_de_entrada_e_a_do_ultralytics_em_multiplos_de_32():
    assert forma_de_entrada(720, 1280, 960) == (544, 960)
    assert forma_de_entrada(1080, 1920, 960) == (544, 960)
    # A XM de duas lentes, em pé.
    assert forma_de_entrada(2592, 2304, 960) == (960, 864)
    assert forma_de_entrada(448, 800, 960) == (544, 960)
